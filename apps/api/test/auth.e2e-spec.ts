import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { ActionTokenPurpose, REFRESH_REUSE_GRACE_SECONDS } from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { ActionTokensService, hashToken } from '../src/modules/auth/action-tokens.service';
import { ActionToken } from '../src/modules/auth/entities/action-token.entity';
import { EmailProvider } from '../src/modules/emails/email.provider';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { User } from '../src/modules/users/entities/user.entity';
import { uniq } from './fixtures';

const PASSWORD = 'correct horse battery';

// GR-6: creator auth API (register, verify, login, refresh, logout, forgot, reset, me).
describe('creator auth (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let outbox: PreviewEmailProvider['outbox'];

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();
  const newEmail = () => `${uniq('creator')}@test.local`;

  /** The raw token from the last email of a template sent to an address. */
  function linkToken(to: string, template: string): string {
    const email = [...outbox].reverse().find((e) => e.to === to && e.template === template);
    const match = email?.text.match(/token=([A-Za-z0-9_-]+)/);
    if (!match) throw new Error(`No ${template} link for ${to}`);
    return match[1];
  }

  function cookies(res: request.Response): string[] {
    return ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  }

  async function register(email = newEmail()) {
    const res = await request(server())
      .post('/api/auth/register')
      .send({
        email,
        password: PASSWORD,
        displayName: 'Ada',
        acceptTerms: true,
        acceptGuidelines: true,
      })
      .expect(201);
    return { email, res };
  }

  it('gives each creator a unique public slug, even with the same name', async () => {
    const a = await register();
    const b = await register();
    const slugs = [a.res.body.user.creator.slug, b.res.body.user.creator.slug];
    for (const slug of slugs) expect(slug).toMatch(/^ada(-[0-9a-f]{6})?$/);
    expect(slugs[0]).not.toBe(slugs[1]);
  });

  it('registers, verifies the email, logs in and reads me', async () => {
    const { email, res } = await register();
    expect(res.body.user).toMatchObject({
      email,
      emailVerified: false,
      creator: { slug: expect.stringMatching(/^ada(-[0-9a-f]{6})?$/), displayName: 'Ada' },
    });
    const set = cookies(res).join(';');
    expect(set).toContain('gr_access=');
    expect(set).toContain('HttpOnly');
    expect(set).toContain('SameSite=Lax');

    const user = await db.getRepository(User).findOneByOrFail({ email });
    expect(user).toMatchObject({
      termsVersionAccepted: '2026-12',
      guidelinesVersionAccepted: '2026-12',
    });

    // Unverified: me works, creator routes don't.
    const me = await request(server())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${res.body.accessToken}`)
      .expect(200);
    expect(me.body.emailVerified).toBe(false);

    const token = linkToken(email, 'C-E01');
    const verified = await request(server()).post('/api/auth/verify').send({ token }).expect(200);
    expect(verified.body).toEqual({ verified: true, alreadyVerified: false });
    // Reusing the link of a verified account is a friendly no-op.
    expect(
      (await request(server()).post('/api/auth/verify').send({ token }).expect(200)).body
        .alreadyVerified,
    ).toBe(true);
    // Only the hash is stored.
    expect(await db.getRepository(ActionToken).existsBy({ tokenHash: hashToken(token) })).toBe(
      true,
    );

    const login = await request(server())
      .post('/api/auth/login')
      .send({ email: email.toUpperCase(), password: PASSWORD })
      .expect(200);
    expect(login.body.user.emailVerified).toBe(true);
    await request(server()).get('/api/auth/me').set('Cookie', cookies(login)).expect(200);
  });

  it('rejects a taken email, a short password and unaccepted terms', async () => {
    const { email } = await register();
    const base = {
      password: PASSWORD,
      displayName: 'B',
      acceptTerms: true,
      acceptGuidelines: true,
    };
    const dup = await request(server())
      .post('/api/auth/register')
      .send({ ...base, email })
      .expect(409);
    expect(dup.body.error).toBe('email_in_use');
    await request(server())
      .post('/api/auth/register')
      .send({ ...base, email: newEmail(), password: 'short' })
      .expect(400);
    await request(server())
      .post('/api/auth/register')
      .send({ ...base, email: newEmail(), acceptTerms: false })
      .expect(400);
    // Strings are not consent, even "true" (implicit conversion would turn "false" into true).
    for (const acceptTerms of ['false', 'true', 'yes', 1]) {
      await request(server())
        .post('/api/auth/register')
        .send({ ...base, email: newEmail(), acceptTerms })
        .expect(400);
    }
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    const { email } = await register();
    const wrong = await request(server())
      .post('/api/auth/login')
      .send({ email, password: 'wrong password!' })
      .expect(401);
    const unknown = await request(server())
      .post('/api/auth/login')
      .send({ email: newEmail(), password: PASSWORD })
      .expect(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('rejects an expired verification link', async () => {
    const { email } = await register();
    const token = linkToken(email, 'C-E01');
    await db
      .getRepository(ActionToken)
      .update({ tokenHash: hashToken(token) }, { expiresAt: new Date(Date.now() - 1000) });
    const res = await request(server()).post('/api/auth/verify').send({ token }).expect(410);
    expect(res.body.error).toBe('link_expired');
  });

  it('limits verification resends to 3 per hour', async () => {
    const { res } = await register(); // 1st email
    const auth = { Authorization: `Bearer ${res.body.accessToken}` };
    await request(server()).post('/api/auth/verify/resend').set(auth).expect(200); // 2nd
    await request(server()).post('/api/auth/verify/resend').set(auth).expect(200); // 3rd
    await request(server()).post('/api/auth/verify/resend').set(auth).expect(429);
  });

  it('answers forgot-password the same way for known and unknown emails', async () => {
    const { email } = await register();
    const known = await request(server()).post('/api/auth/forgot').send({ email }).expect(200);
    const unknown = await request(server())
      .post('/api/auth/forgot')
      .send({ email: newEmail() })
      .expect(200);
    expect(known.body).toEqual(unknown.body);
  });

  it('resets the password once, ends every session and emails C-E03', async () => {
    const { email, res } = await register();
    const oldSession = cookies(res);
    await request(server()).post('/api/auth/forgot').send({ email }).expect(200);
    const token = linkToken(email, 'C-E02');
    const newPassword = 'a brand new passphrase';

    await request(server())
      .post('/api/auth/reset')
      .send({ token, password: newPassword })
      .expect(200);
    const reused = await request(server())
      .post('/api/auth/reset')
      .send({ token, password: newPassword })
      .expect(410);
    expect(reused.body.error).toBe('link_expired');

    // Old access token and refresh token are both dead.
    await request(server()).get('/api/auth/me').set('Cookie', oldSession).expect(401);
    await request(server()).post('/api/auth/refresh').set('Cookie', oldSession).expect(401);
    await request(server()).post('/api/auth/login').send({ email, password: PASSWORD }).expect(401);
    await request(server())
      .post('/api/auth/login')
      .send({ email, password: newPassword })
      .expect(200);
    expect(outbox.some((e) => e.to === email && e.template === 'C-E03')).toBe(true);
  });

  it('rotates refresh tokens and revokes everything when an old one is reused', async () => {
    const { res } = await register();
    const first = cookies(res);
    const rotated = await request(server())
      .post('/api/auth/refresh')
      .set('Cookie', first)
      .expect(200);
    const second = cookies(rotated);
    await request(server()).get('/api/auth/me').set('Cookie', second).expect(200);

    // Replaying the first refresh token after the grace window looks like theft: every session ends.
    await ageUsedRefreshTokens(REFRESH_REUSE_GRACE_SECONDS + 1);
    await request(server()).post('/api/auth/refresh').set('Cookie', first).expect(401);
    await request(server()).get('/api/auth/me').set('Cookie', second).expect(401);
    await request(server()).post('/api/auth/refresh').set('Cookie', second).expect(401);
  });

  /** Moves every used refresh token's use back in time, as if the grace window had passed. */
  async function ageUsedRefreshTokens(seconds: number) {
    await db.query(
      `UPDATE action_tokens SET used_at = used_at - make_interval(secs => $1)
       WHERE purpose = 'refresh_session' AND used_at IS NOT NULL`,
      [seconds],
    );
  }

  describe('two tabs refreshing at once (GR-54)', () => {
    it('both get a session instead of signing the creator out everywhere', async () => {
      const { res } = await register();
      const first = cookies(res);
      const both = await Promise.all(
        [1, 2].map(() => request(server()).post('/api/auth/refresh').set('Cookie', first)),
      );
      expect(both.map((r) => r.status)).toEqual([200, 200]);
      for (const r of both) {
        await request(server()).get('/api/auth/me').set('Cookie', cookies(r)).expect(200);
        await request(server()).post('/api/auth/refresh').set('Cookie', cookies(r)).expect(200);
      }
    });

    it('a just-rotated token works again inside the window, never after it', async () => {
      const { res } = await register();
      const first = cookies(res);
      await request(server()).post('/api/auth/refresh').set('Cookie', first).expect(200);
      await request(server()).post('/api/auth/refresh').set('Cookie', first).expect(200);
      await ageUsedRefreshTokens(REFRESH_REUSE_GRACE_SECONDS + 1);
      await request(server()).post('/api/auth/refresh').set('Cookie', first).expect(401);
    });

    it('logout closes the window: the logged-out token never refreshes', async () => {
      const { res } = await register();
      const first = cookies(res);
      const rotated = await request(server())
        .post('/api/auth/refresh')
        .set('Cookie', first)
        .expect(200);
      await request(server()).post('/api/auth/logout').set('Cookie', cookies(rotated)).expect(200);
      await request(server()).post('/api/auth/refresh').set('Cookie', cookies(rotated)).expect(401);
      // The token rotated a moment ago led to the session that just logged out: it can't reopen one.
      await request(server()).post('/api/auth/refresh').set('Cookie', first).expect(401);
    });

    it('a password change closes the window for every earlier token', async () => {
      const { email, res } = await register();
      await db.query(`UPDATE users SET email_verified_at = now() WHERE email = $1`, [email]);
      const first = cookies(res);
      const rotated = await request(server())
        .post('/api/auth/refresh')
        .set('Cookie', first)
        .expect(200);
      await request(server())
        .post('/api/auth/password')
        .set('Cookie', cookies(rotated))
        .send({ currentPassword: PASSWORD, newPassword: `${PASSWORD}-new` })
        .expect(200);
      // Within seconds of its rotation, but the password change revoked it.
      await request(server()).post('/api/auth/refresh').set('Cookie', first).expect(401);
      await request(server()).post('/api/auth/refresh').set('Cookie', cookies(rotated)).expect(401);
    });
  });

  it('logs out by revoking the refresh token and clearing cookies', async () => {
    const { res } = await register();
    const session = cookies(res);
    const out = await request(server()).post('/api/auth/logout').set('Cookie', session).expect(200);
    expect(cookies(out).join(';')).toContain('gr_refresh=;');
    await request(server()).post('/api/auth/refresh').set('Cookie', session).expect(401);
  });

  it('rate limits login to 10 per 15 minutes per IP and email', async () => {
    process.env.RATE_LIMIT_ENABLED = 'true';
    try {
      const email = newEmail();
      for (let i = 0; i < 10; i++) {
        await request(server())
          .post('/api/auth/login')
          .send({ email, password: 'nope nope nope' })
          .expect(401);
      }
      await request(server())
        .post('/api/auth/login')
        .send({ email, password: 'nope nope nope' })
        .expect(429);
      // Another email from the same IP is still allowed.
      await request(server())
        .post('/api/auth/login')
        .send({ email: newEmail(), password: 'nope nope nope' })
        .expect(401);
    } finally {
      process.env.RATE_LIMIT_ENABLED = 'false';
    }
  });

  it('keeps issued action tokens hashed and single use', async () => {
    const tokens = app.get(ActionTokensService);
    const { token } = await tokens.issue(
      ActionTokenPurpose.VerifyEmail,
      '00000000-0000-0000-0000-000000000001',
      60,
    );
    expect(await tokens.consume(ActionTokenPurpose.VerifyEmail, token)).not.toBeNull();
    expect(await tokens.consume(ActionTokenPurpose.VerifyEmail, token)).toBeNull();
  });
});
