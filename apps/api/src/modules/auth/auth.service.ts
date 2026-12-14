import {
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  ActionTokenPurpose,
  CHANGE_EMAIL_TTL_SECONDS,
  GUIDELINES_VERSION,
  REFRESH_REUSE_GRACE_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  RESET_PASSWORD_TTL_SECONDS,
  TERMS_VERSION,
  VERIFY_EMAIL_TTL_SECONDS,
  UserRole,
  VERIFY_RESEND_MAX_PER_HOUR,
} from '@guestrole/shared';
import * as argon2 from 'argon2';
import { DataSource, type EntityManager, IsNull, Not } from 'typeorm';
import { CreatorSlugHistory } from '../creators/creator-slug-history.entity';
import { Creator } from '../creators/creator.entity';
import { slugCandidates } from '../creators/slug';
import { EmailService } from '../emails/email.service';
import { EMAIL_CONFIG, type EmailConfig } from '../emails/email.config';
import { User } from '../users/entities/user.entity';
import { ActionTokensService, hashToken } from './action-tokens.service';
import type { LoginDto, RegisterDto } from './auth.dto';

/** What a valid access token says. `sv` must match users.session_version. */
export interface AccessClaims {
  sub: string;
  cid: string;
  sv: number;
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

export interface SessionUser {
  id: string;
  email: string;
  emailVerified: boolean;
  creator: { id: string; slug: string | null; displayName: string; stripeReady: boolean };
}

/** Same response for a wrong email and a wrong password. */
const INVALID_LOGIN = 'Incorrect email or password';

/**
 * Creator accounts (GR-6). Fans never log in. Passwords are argon2id;
 * verification, reset and refresh tokens are hashed single-use action tokens.
 * Access JWTs are short-lived and carry the user's session_version, so a
 * password reset (which bumps it) ends every session at once.
 */
@Injectable()
export class AuthService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tokens: ActionTokensService,
    private readonly jwt: JwtService,
    private readonly emails: EmailService,
    @Inject(EMAIL_CONFIG) private readonly emailConfig: EmailConfig,
  ) {}

  async register(dto: RegisterDto): Promise<Session> {
    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    const user = await this.dataSource.transaction(async (em) => {
      const exists = await em.getRepository(User).existsBy({ email: dto.email });
      if (exists)
        throw new ConflictException({
          error: 'email_in_use',
          message: 'This email is already in use',
        });
      const created = await em.getRepository(User).save({
        email: dto.email,
        passwordHash,
        termsVersionAccepted: TERMS_VERSION,
        guidelinesVersionAccepted: GUIDELINES_VERSION,
      });
      const displayName = dto.displayName.trim();
      await em
        .getRepository(Creator)
        .save({ userId: created.id, displayName, slug: await freeSlug(em, displayName) });
      return created;
    });
    await this.sendVerification(user);
    return this.startSession(user.id);
  }

  async login(dto: LoginDto): Promise<Session> {
    const user = await this.dataSource.getRepository(User).findOne({
      where: { email: dto.email },
      select: { id: true, passwordHash: true, role: true },
    });
    // Verify against a dummy hash when the user doesn't exist, so timing doesn't leak accounts.
    const hash = user?.passwordHash ?? DUMMY_HASH;
    const ok = await argon2.verify(hash, dto.password).catch(() => false);
    // Admin logins have no creator profile: they sign in to the admin console only (GR-32).
    if (!user || !ok || user.role !== UserRole.Creator) {
      throw new UnauthorizedException(INVALID_LOGIN);
    }
    await this.assertNotRestricted(user.id);
    return this.startSession(user.id);
  }

  /**
   * Rotates the refresh token. Reusing an already rotated token revokes every session (theft), except within
   * REFRESH_REUSE_GRACE_SECONDS of its rotation: two tabs refreshing at the same moment send the same cookie, and
   * the loser used to sign the creator out everywhere (GR-54). Inside the window the loser gets its own session.
   * Logout, password changes and theft revocation set `revoked_at`, which closes the window.
   */
  async refresh(rawRefresh: string | undefined, now = new Date()): Promise<Session> {
    const used = await this.tokens.consume(ActionTokenPurpose.RefreshSession, rawRefresh);
    if (!used) {
      const known = await this.tokens.lookup(ActionTokenPurpose.RefreshSession, rawRefresh);
      if (known?.usedAt && !known.revokedAt && known.expiresAt > now) {
        if (now.getTime() - known.usedAt.getTime() <= REFRESH_REUSE_GRACE_SECONDS * 1000) {
          await this.assertNotRestricted(known.subjectId);
          return this.startSession(known.subjectId);
        }
      }
      if (known?.usedAt) await this.revokeAllSessions(known.subjectId);
      throw new UnauthorizedException('Session expired');
    }
    await this.assertNotRestricted(used.subjectId);
    return this.startSession(used.subjectId);
  }

  /** Revokes this refresh token and the ones rotated before it, so none of them reopens a session. */
  async logout(rawRefresh: string | undefined): Promise<void> {
    const known = await this.tokens.lookup(ActionTokenPurpose.RefreshSession, rawRefresh);
    await this.tokens.revoke(ActionTokenPurpose.RefreshSession, rawRefresh);
    if (known) await this.tokens.revokeUsed(ActionTokenPurpose.RefreshSession, known.subjectId);
  }

  /** Single-use, 24 h. Reusing a link of an already verified account is a friendly no-op. */
  async verifyEmail(rawToken: string): Promise<{ verified: true; alreadyVerified: boolean }> {
    const token = await this.tokens.consume(ActionTokenPurpose.VerifyEmail, rawToken);
    if (!token) {
      const known = await this.tokens.lookup(ActionTokenPurpose.VerifyEmail, rawToken);
      const user =
        known && (await this.dataSource.getRepository(User).findOneBy({ id: known.subjectId }));
      if (user?.emailVerifiedAt) return { verified: true, alreadyVerified: true };
      throw new GoneException({
        error: 'link_expired',
        message: 'This link has expired or was already used',
      });
    }
    const users = this.dataSource.getRepository(User);
    const user = await users.findOneByOrFail({ id: token.subjectId });
    if (user.emailVerifiedAt) return { verified: true, alreadyVerified: true };
    await users.update(user.id, { emailVerifiedAt: new Date() });
    return { verified: true, alreadyVerified: false };
  }

  /** At most VERIFY_RESEND_MAX_PER_HOUR verification emails per account per hour. */
  async resendVerification(userId: string): Promise<{ sent: boolean; alreadyVerified: boolean }> {
    const user = await this.dataSource.getRepository(User).findOneByOrFail({ id: userId });
    if (user.emailVerifiedAt) return { sent: false, alreadyVerified: true };
    const recent = await this.tokens.countIssuedSince(
      ActionTokenPurpose.VerifyEmail,
      user.id,
      new Date(Date.now() - 3600 * 1000),
    );
    if (recent >= VERIFY_RESEND_MAX_PER_HOUR) {
      throw new HttpException(
        { error: 'too_many_requests', message: 'Please wait before asking for another email' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    await this.tokens.revokeAll(ActionTokenPurpose.VerifyEmail, user.id);
    await this.sendVerification(user);
    return { sent: true, alreadyVerified: false };
  }

  /** Always resolves the same way, whether or not the email has an account. */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.dataSource.getRepository(User).findOneBy({ email });
    if (!user) return;
    await this.tokens.revokeAll(ActionTokenPurpose.ResetPassword, user.id);
    const { token } = await this.tokens.issue(
      ActionTokenPurpose.ResetPassword,
      user.id,
      RESET_PASSWORD_TTL_SECONDS,
    );
    await this.emails.send({
      template: 'C-E02',
      to: user.email,
      idempotencyKey: `user:${user.id}:C-E02:${hashToken(token).slice(0, 16)}`,
      data: { resetUrl: this.emails.webUrl(`/auth/reset?token=${encodeURIComponent(token)}`) },
    });
  }

  /** Single-use, 1 h. Ends every other session and sends C-E03. */
  async resetPassword(rawToken: string, password: string): Promise<void> {
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const user = await this.dataSource.transaction(async (em) => {
      const token = await this.tokens.consume(ActionTokenPurpose.ResetPassword, rawToken, em);
      if (!token) {
        throw new GoneException({
          error: 'link_expired',
          message: 'This link has expired or was already used',
        });
      }
      const users = em.getRepository(User);
      await users.update(token.subjectId, {
        passwordHash,
        sessionVersion: () => 'session_version + 1',
      });
      await this.tokens.revokeAll(ActionTokenPurpose.RefreshSession, token.subjectId, em);
      return users.findOneByOrFail({ id: token.subjectId });
    });
    await this.emails.send({
      template: 'C-E03',
      to: user.email,
      idempotencyKey: `user:${user.id}:C-E03:password:${user.sessionVersion}`,
      data: { changed: 'password', supportEmail: this.emailConfig.supportEmail },
    });
  }

  /**
   * C11 change of login email: confirm the password, then send a link to the
   * new address (C-E01, 24 h). The login email only changes when that link is
   * used, so a typo can't lock the creator out.
   */
  async requestEmailChange(
    userId: string,
    newEmail: string,
    password: string,
  ): Promise<{ pendingEmail: string }> {
    const user = await this.withPassword(userId);
    await this.assertPassword(user, password);
    if (newEmail === user.email) {
      throw new UnprocessableEntityException({
        error: 'same_email',
        message: 'That is already your email.',
      });
    }
    if (await this.dataSource.getRepository(User).existsBy({ email: newEmail })) {
      throw new ConflictException({
        error: 'email_taken',
        message: 'Another account uses this email.',
      });
    }
    await this.dataSource.getRepository(User).update(user.id, { pendingEmail: newEmail });
    await this.tokens.revokeAll(ActionTokenPurpose.ChangeEmail, user.id);
    const { token } = await this.tokens.issue(
      ActionTokenPurpose.ChangeEmail,
      user.id,
      CHANGE_EMAIL_TTL_SECONDS,
    );
    await this.emails.send({
      template: 'C-E01',
      to: newEmail,
      idempotencyKey: `user:${user.id}:C-E01:change:${hashToken(token).slice(0, 16)}`,
      data: {
        verifyUrl: this.emails.webUrl(`/auth/email/confirm?token=${encodeURIComponent(token)}`),
      },
    });
    return { pendingEmail: newEmail };
  }

  /** The link from the new address: switch the login email and tell the old address (C-E03). */
  async confirmEmailChange(rawToken: string): Promise<{ email: string }> {
    const { user, oldEmail } = await this.dataSource.transaction(async (em) => {
      const token = await this.tokens.consume(ActionTokenPurpose.ChangeEmail, rawToken, em);
      if (!token) {
        throw new GoneException({
          error: 'link_expired',
          message: 'This link has expired or was already used',
        });
      }
      const users = em.getRepository(User);
      const current = await users
        .createQueryBuilder('u')
        .addSelect('u.pendingEmail')
        .setLock('pessimistic_write')
        .where('u.id = :id', { id: token.subjectId })
        .getOneOrFail();
      if (!current.pendingEmail) {
        throw new GoneException({
          error: 'link_expired',
          message: 'This link has expired or was already used',
        });
      }
      if (await users.existsBy({ email: current.pendingEmail })) {
        throw new ConflictException({
          error: 'email_taken',
          message: 'Another account uses this email.',
        });
      }
      await users.update(current.id, {
        email: current.pendingEmail,
        pendingEmail: null,
        emailVerifiedAt: new Date(),
      });
      return { user: await users.findOneByOrFail({ id: current.id }), oldEmail: current.email };
    });
    await this.emails.send({
      template: 'C-E03',
      to: oldEmail,
      idempotencyKey: `user:${user.id}:C-E03:email:${hashToken(rawToken).slice(0, 16)}`,
      data: { changed: 'email', supportEmail: this.emailConfig.supportEmail },
    });
    return { email: user.email };
  }

  /** C11 change password: ends every session (this one gets a new one) and sends C-E03. */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<Session> {
    const user = await this.withPassword(userId);
    await this.assertPassword(user, currentPassword);
    const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
    await this.dataSource.transaction(async (em) => {
      await em.getRepository(User).update(user.id, {
        passwordHash,
        sessionVersion: () => 'session_version + 1',
      });
      await this.tokens.revokeAll(ActionTokenPurpose.RefreshSession, user.id, em);
    });
    const updated = await this.dataSource.getRepository(User).findOneByOrFail({ id: user.id });
    await this.emails.send({
      template: 'C-E03',
      to: updated.email,
      idempotencyKey: `user:${user.id}:C-E03:password:${updated.sessionVersion}`,
      data: { changed: 'password', supportEmail: this.emailConfig.supportEmail },
    });
    return this.startSession(user.id);
  }

  private withPassword(userId: string) {
    return this.dataSource
      .getRepository(User)
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.id = :userId', { userId })
      .getOneOrFail();
  }

  private async assertPassword(user: User, password: string) {
    if (!(await argon2.verify(user.passwordHash, password).catch(() => false))) {
      throw new UnprocessableEntityException({
        error: 'wrong_password',
        message: 'Your current password is not right.',
      });
    }
  }

  /** Checks an access JWT against the user's current session version. */
  async authenticate(accessToken: string | undefined): Promise<SessionUser | null> {
    if (!accessToken) return null;
    let claims: AccessClaims;
    try {
      claims = await this.jwt.verifyAsync<AccessClaims>(accessToken);
    } catch {
      return null;
    }
    const user = await this.dataSource.getRepository(User).findOneBy({ id: claims.sub });
    if (!user || user.sessionVersion !== claims.sv || user.role !== UserRole.Creator) return null;
    const restricted = await this.dataSource
      .getRepository(Creator)
      .existsBy({ userId: user.id, restrictedAt: Not(IsNull()) });
    if (restricted) return null;
    return this.describe(user);
  }

  async me(userId: string): Promise<SessionUser> {
    return this.describe(await this.dataSource.getRepository(User).findOneByOrFail({ id: userId }));
  }

  /** A restricted creator (GR-32) cannot sign in or refresh a session. */
  private async assertNotRestricted(userId: string) {
    const restricted = await this.dataSource
      .getRepository(Creator)
      .existsBy({ userId, restrictedAt: Not(IsNull()) });
    if (restricted) {
      throw new ForbiddenException({
        error: 'account_restricted',
        message: 'This account is restricted. Contact support.',
      });
    }
  }

  private async startSession(userId: string): Promise<Session> {
    const user = await this.dataSource.getRepository(User).findOneByOrFail({ id: userId });
    const described = await this.describe(user);
    const claims: AccessClaims = {
      sub: user.id,
      cid: described.creator.id,
      sv: user.sessionVersion,
    };
    const accessToken = await this.jwt.signAsync(claims, { expiresIn: ACCESS_TOKEN_TTL_SECONDS });
    const { token: refreshToken } = await this.tokens.issue(
      ActionTokenPurpose.RefreshSession,
      user.id,
      REFRESH_TOKEN_TTL_SECONDS,
    );
    return { accessToken, refreshToken, user: described };
  }

  private async revokeAllSessions(userId: string) {
    await this.tokens.revokeAll(ActionTokenPurpose.RefreshSession, userId);
    await this.dataSource
      .getRepository(User)
      .update(userId, { sessionVersion: () => 'session_version + 1' });
  }

  private async describe(user: User): Promise<SessionUser> {
    const creator = await this.dataSource.getRepository(Creator).findOneOrFail({
      where: { userId: user.id },
      select: { id: true, slug: true, displayName: true, stripeReady: true },
    });
    return {
      id: user.id,
      email: user.email,
      emailVerified: Boolean(user.emailVerifiedAt),
      creator: {
        id: creator.id,
        slug: creator.slug,
        displayName: creator.displayName,
        stripeReady: creator.stripeReady,
      },
    };
  }

  private async sendVerification(user: User) {
    const { token } = await this.tokens.issue(
      ActionTokenPurpose.VerifyEmail,
      user.id,
      VERIFY_EMAIL_TTL_SECONDS,
    );
    await this.emails.send({
      template: 'C-E01',
      to: user.email,
      idempotencyKey: `user:${user.id}:C-E01:${hashToken(token).slice(0, 16)}`,
      data: { verifyUrl: this.emails.webUrl(`/auth/verify?token=${encodeURIComponent(token)}`) },
    });
  }
}

/** argon2id hash of a random string, used to keep login timing flat for unknown emails. */
export const DUMMY_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHRzb21lc2FsdA$Vn1H2Wl2lE7p1M8+0pY2kq9Qh0h7c9U8m3jZ2c5H6dA';

/**
 * First free slug for a new creator. Soft-deleted creators keep theirs reserved, and old slugs keep redirecting to
 * the creator who changed them (GR-7), so both count as taken.
 */
async function freeSlug(em: EntityManager, displayName: string): Promise<string> {
  for (const slug of slugCandidates(displayName)) {
    const taken =
      (await em.getRepository(Creator).exists({ where: { slug }, withDeleted: true })) ||
      (await em.getRepository(CreatorSlugHistory).exists({ where: { oldSlug: slug } }));
    if (!taken) return slug;
  }
  throw new Error('Could not find a free creator slug');
}
