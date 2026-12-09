import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS } from '@guestrole/shared';
import type { CookieOptions, Request, Response } from 'express';
import {
  ACCESS_COOKIE,
  AUTH_CONFIG,
  type AuthConfig,
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
} from './auth.config';
import {
  ChangeEmailDto,
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  TokenDto,
} from './auth.dto';
import { AllowUnverified, CreatorAuthGuard, CurrentUser } from './auth.guard';
import { AuthService, type Session, type SessionUser } from './auth.service';

const FIFTEEN_MINUTES = 15 * 60_000;
const ONE_HOUR = 3600_000;

/**
 * Creator auth (GR-6). Session tokens travel only in httpOnly, SameSite=Lax
 * cookies (Secure outside local dev); responses carry the user, plus the
 * access token for API tools. Rate limits use @nestjs/throttler.
 */
@Controller('auth')
@UseGuards(ThrottlerGuard)
// The per IP and email login limit applies to login only.
@SkipThrottle({ login: true })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
  ) {}

  /** 5 per hour per IP. */
  @Post('register')
  @Throttle({ default: { limit: 5, ttl: ONE_HOUR } })
  async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) res: Response) {
    return this.withCookies(res, await this.auth.register(dto));
  }

  /** 10 per 15 minutes per IP and email. Same error for a wrong email or password. */
  @Post('login')
  @HttpCode(200)
  @SkipThrottle({ login: false })
  @Throttle({ login: { limit: 10, ttl: FIFTEEN_MINUTES } })
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    return this.withCookies(res, await this.auth.login(dto));
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      return this.withCookies(res, await this.auth.refresh(this.refreshCookie(req)));
    } catch (err) {
      this.clearCookies(res);
      throw err;
    }
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(this.refreshCookie(req));
    this.clearCookies(res);
    return { ok: true };
  }

  @Post('verify')
  @HttpCode(200)
  verify(@Body() dto: TokenDto) {
    return this.auth.verifyEmail(dto.token);
  }

  /** Max 3 verification emails per account per hour. */
  @Post('verify/resend')
  @HttpCode(200)
  @UseGuards(CreatorAuthGuard)
  @AllowUnverified()
  resend(@CurrentUser() user: SessionUser) {
    return this.auth.resendVerification(user.id);
  }

  /** Always the same response, whether or not the email exists. */
  @Post('forgot')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: FIFTEEN_MINUTES } })
  async forgot(@Body() dto: ForgotPasswordDto) {
    await this.auth.forgotPassword(dto.email);
    return { ok: true, message: 'If an account exists for this email, we sent a reset link.' };
  }

  @Post('reset')
  @HttpCode(200)
  async reset(@Body() dto: ResetPasswordDto, @Res({ passthrough: true }) res: Response) {
    await this.auth.resetPassword(dto.token, dto.password);
    this.clearCookies(res);
    return { ok: true };
  }

  /** C11: send a confirmation link to a new login email (needs the current password). 5 per hour. */
  @Post('email')
  @HttpCode(200)
  @UseGuards(CreatorAuthGuard)
  @Throttle({ default: { limit: 5, ttl: ONE_HOUR } })
  changeEmail(@CurrentUser() user: SessionUser, @Body() dto: ChangeEmailDto) {
    return this.auth.requestEmailChange(user.id, dto.newEmail, dto.password);
  }

  /** The link sent to the new address. No session needed: the token is the credential. */
  @Post('email/confirm')
  @HttpCode(200)
  confirmEmail(@Body() dto: TokenDto) {
    return this.auth.confirmEmailChange(dto.token);
  }

  /** C11: ends every other session; this one continues with fresh cookies. 5 per 15 minutes. */
  @Post('password')
  @HttpCode(200)
  @UseGuards(CreatorAuthGuard)
  @Throttle({ default: { limit: 5, ttl: FIFTEEN_MINUTES } })
  async changePassword(
    @CurrentUser() user: SessionUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.withCookies(
      res,
      await this.auth.changePassword(user.id, dto.currentPassword, dto.newPassword),
    );
  }

  @Get('me')
  @UseGuards(CreatorAuthGuard)
  @AllowUnverified()
  me(@CurrentUser() user: SessionUser) {
    return user;
  }

  private withCookies(res: Response, session: Session) {
    res.cookie(ACCESS_COOKIE, session.accessToken, this.cookie(ACCESS_TOKEN_TTL_SECONDS, '/'));
    res.cookie(
      REFRESH_COOKIE,
      session.refreshToken,
      this.cookie(REFRESH_TOKEN_TTL_SECONDS, REFRESH_COOKIE_PATH),
    );
    return {
      user: session.user,
      accessToken: session.accessToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    };
  }

  private clearCookies(res: Response) {
    res.clearCookie(ACCESS_COOKIE, this.cookie(0, '/'));
    res.clearCookie(REFRESH_COOKIE, this.cookie(0, REFRESH_COOKIE_PATH));
  }

  private cookie(maxAgeSeconds: number, path: string): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.secureCookies,
      sameSite: 'lax',
      path,
      maxAge: maxAgeSeconds * 1000,
    };
  }

  private refreshCookie(req: Request): string | undefined {
    return (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];
  }
}
