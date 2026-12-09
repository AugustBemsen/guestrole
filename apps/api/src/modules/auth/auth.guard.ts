import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ACCESS_COOKIE } from './auth.config';
import { AuthService, type SessionUser } from './auth.service';

export const ALLOW_UNVERIFIED = 'auth:allowUnverified';

/** Lets a signed-in but not yet verified creator through (resend verification, me, logout). */
export const AllowUnverified = () => SetMetadata(ALLOW_UNVERIFIED, true);

type AuthedRequest = Request & { auth?: SessionUser };

function accessTokenFrom(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return (req.cookies as Record<string, string> | undefined)?.[ACCESS_COOKIE];
}

/**
 * Requires a signed-in creator with a verified email (GR-6). Reads the access
 * token from the httpOnly cookie, or a Bearer header for API tools (Bruno).
 * Creator IDs for scoping always come from here, never from the request.
 */
@Injectable()
export class CreatorAuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const user = await this.auth.authenticate(accessTokenFrom(req));
    if (!user) throw new UnauthorizedException('Sign in required');
    const allowUnverified = this.reflector.getAllAndOverride<boolean>(ALLOW_UNVERIFIED, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!user.emailVerified && !allowUnverified) {
      throw new ForbiddenException({
        error: 'email_not_verified',
        message: 'Verify your email first',
      });
    }
    req.auth = user;
    return true;
  }
}

/** The signed-in creator's session, set by CreatorAuthGuard. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): SessionUser => {
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
    if (!user) throw new UnauthorizedException();
    return user;
  },
);
