import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { ADMIN_SESSION_TTL_SECONDS, UserRole } from '@guestrole/shared';
import * as argon2 from 'argon2';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { DUMMY_HASH } from '../auth/auth.service';
import { User } from '../users/entities/user.entity';
import { AdminAuditService } from './admin-audit.service';

/** Admin tokens carry this audience, so a creator token never opens the console and vice versa. */
export const ADMIN_AUDIENCE = 'guestrole-admin';
export const ADMIN_COOKIE = 'gr_admin';

export interface AdminUser {
  id: string;
  email: string;
}

interface AdminClaims {
  sub: string;
  sv: number;
}

type AdminRequest = Request & { admin?: AdminUser };

export function adminTokenFrom(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return (req.cookies as Record<string, string> | undefined)?.[ADMIN_COOKIE];
}

/**
 * Admin sign-in (GR-32). Admins are users with `role = admin`, created by `pnpm admin:create`. A session is one
 * JWT valid ADMIN_SESSION_TTL_SECONDS (12 hours) with no refresh, so admins sign in again at least twice a day.
 * Changing the admin's password or session version ends it at once.
 */
@Injectable()
export class AdminAuthService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly jwt: JwtService,
    private readonly audit: AdminAuditService,
  ) {}

  async login(email: string, password: string) {
    const user = await this.db.getRepository(User).findOne({
      where: { email },
      select: { id: true, email: true, passwordHash: true, role: true, sessionVersion: true },
    });
    const ok = await argon2.verify(user?.passwordHash ?? DUMMY_HASH, password).catch(() => false);
    if (!user || !ok || user.role !== UserRole.Admin) {
      throw new UnauthorizedException('Incorrect email or password');
    }
    const token = await this.jwt.signAsync(
      { sub: user.id, sv: user.sessionVersion } satisfies AdminClaims,
      {
        audience: ADMIN_AUDIENCE,
        expiresIn: ADMIN_SESSION_TTL_SECONDS,
      },
    );
    await this.audit.record({
      adminUserId: user.id,
      action: 'admin.sign_in',
      targetType: 'admin',
      targetId: user.id,
    });
    return {
      token,
      expiresAt: new Date(Date.now() + ADMIN_SESSION_TTL_SECONDS * 1000).toISOString(),
      admin: { id: user.id, email: user.email },
    };
  }

  async authenticate(token: string | undefined): Promise<AdminUser | null> {
    if (!token) return null;
    let claims: AdminClaims;
    try {
      claims = await this.jwt.verifyAsync<AdminClaims>(token, { audience: ADMIN_AUDIENCE });
    } catch {
      return null;
    }
    const user = await this.db.getRepository(User).findOneBy({ id: claims.sub });
    if (!user || user.role !== UserRole.Admin || user.sessionVersion !== claims.sv) return null;
    return { id: user.id, email: user.email };
  }
}

/** Every /api/admin route except sign-in. Anyone else gets 404: the console does not admit it exists. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly auth: AdminAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AdminRequest>();
    const admin = await this.auth.authenticate(adminTokenFrom(req));
    if (!admin) throw new NotFoundException();
    req.admin = admin;
    return true;
  }
}

export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): AdminUser => {
  const admin = ctx.switchToHttp().getRequest<AdminRequest>().admin;
  if (!admin) throw new NotFoundException();
  return admin;
});
