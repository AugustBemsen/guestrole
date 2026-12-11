import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ADMIN_SESSION_TTL_SECONDS } from '@guestrole/shared';
import type { CookieOptions, Response } from 'express';
import { AUTH_CONFIG, type AuthConfig } from '../auth/auth.config';
import {
  AdminAuditQuery,
  AdminLoginDto,
  AdminMarkPaidDto,
  AdminReasonDto,
  AdminPayoutHoldDto,
  AdminRecordPayoutDto,
  AdminRefundDto,
  AdminReissueDto,
  AdminResendDto,
  AdminRevokeDto,
  AdminSearchQuery,
} from './admin.dto';
import {
  ADMIN_COOKIE,
  AdminAuthService,
  AdminGuard,
  type AdminUser,
  CurrentAdmin,
} from './admin-auth';
import { AdminService } from './admin.service';

/** The admin cookie only goes to the admin API. */
export const ADMIN_COOKIE_PATH = '/api/admin';
const FIFTEEN_MINUTES = 15 * 60_000;

/** Admin sign-in (GR-32). The only admin route open to anyone, and rate limited. */
@Controller('admin/session')
export class AdminSessionController {
  constructor(
    private readonly auth: AdminAuthService,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
  ) {}

  /** 5 per 15 minutes per IP. Same error for a wrong email, a wrong password or a non-admin. */
  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: FIFTEEN_MINUTES } })
  async login(@Body() dto: AdminLoginDto, @Res({ passthrough: true }) res: Response) {
    const session = await this.auth.login(dto.email, dto.password);
    res.cookie(ADMIN_COOKIE, session.token, this.cookie(ADMIN_SESSION_TTL_SECONDS));
    return { admin: session.admin, expiresAt: session.expiresAt, token: session.token };
  }

  @Get()
  @UseGuards(AdminGuard)
  me(@CurrentAdmin() admin: AdminUser) {
    return { admin };
  }

  @Delete()
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(ADMIN_COOKIE, this.cookie(0));
    return { ok: true };
  }

  private cookie(maxAgeSeconds: number): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.secureCookies,
      // Strict: the console never needs the cookie on a cross-site navigation.
      sameSite: 'strict',
      path: ADMIN_COOKIE_PATH,
      maxAge: maxAgeSeconds * 1000,
    };
  }
}

/**
 * The admin console API (GR-32). Every route answers 404 to anyone who is not a signed-in admin. Views are
 * logged; every action needs a reason and writes one audit row.
 */
@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  // ---- Views ----

  @Get('search')
  search(@CurrentAdmin() admin: AdminUser, @Query() query: AdminSearchQuery) {
    return this.admin.search(admin, query.q);
  }

  @Get('creators/:id')
  creator(@CurrentAdmin() admin: AdminUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.creator(admin, id);
  }

  @Get('projects/:id')
  project(@CurrentAdmin() admin: AdminUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.project(admin, id);
  }

  @Get('orders/:id')
  order(@CurrentAdmin() admin: AdminUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.order(admin, id);
  }

  @Get('audit')
  audit(@Query() query: AdminAuditQuery) {
    return this.admin.auditLog(query);
  }

  // ---- Order actions ----

  @Post('orders/:id/resend')
  @HttpCode(200)
  resend(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminResendDto,
  ) {
    return this.admin.resendEmail(admin, id, dto.kind, dto.reason);
  }

  @Post('orders/:id/reissue-link')
  @HttpCode(200)
  reissue(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReissueDto,
  ) {
    return this.admin.reissueLink(admin, id, dto.link, dto.reason);
  }

  @Post('orders/:id/revoke-link')
  @HttpCode(200)
  revoke(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminRevokeDto,
  ) {
    return this.admin.revokeLink(admin, id, dto.link, dto.reason);
  }

  @Post('orders/:id/refund')
  @HttpCode(200)
  refund(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminRefundDto,
  ) {
    return this.admin.refund(admin, id, dto.amountCents, dto.reason);
  }

  // ---- Project, creator and payout actions ----

  @Post('projects/:id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReasonDto,
  ) {
    return this.admin.cancelProject(admin, id, dto.reason);
  }

  @Post('creators/:id/restrict')
  @HttpCode(200)
  restrict(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReasonDto,
  ) {
    return this.admin.setRestricted(admin, id, true, dto.reason);
  }

  @Post('creators/:id/unrestrict')
  @HttpCode(200)
  unrestrict(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReasonDto,
  ) {
    return this.admin.setRestricted(admin, id, false, dto.reason);
  }

  @Post('creators/:id/payouts')
  recordPayout(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminRecordPayoutDto,
  ) {
    return this.admin.recordPayout(admin, id, dto);
  }

  @Post('creators/:id/payouts/pause')
  @HttpCode(200)
  pausePayouts(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReasonDto,
  ) {
    return this.admin.setPayoutsPaused(admin, id, true, dto.reason);
  }

  @Post('creators/:id/payouts/resume')
  @HttpCode(200)
  resumePayouts(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReasonDto,
  ) {
    return this.admin.setPayoutsPaused(admin, id, false, dto.reason);
  }

  @Post('orders/:id/payout-hold')
  @HttpCode(200)
  payoutHold(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminPayoutHoldDto,
  ) {
    return this.admin.setPayoutHold(admin, id, dto.held, dto.reason);
  }

  @Post('payouts/:id/retry')
  @HttpCode(200)
  retryPayout(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReasonDto,
  ) {
    return this.admin.retryPayout(admin, id, dto.reason);
  }

  @Post('payouts/:id/paid')
  @HttpCode(200)
  markPaid(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminMarkPaidDto,
  ) {
    return this.admin.markPayoutPaid(admin, id, dto.stripeTransferId ?? null, dto.reason);
  }

  // ---- Materials ----

  @Post('participants/:id/materials/view')
  @HttpCode(200)
  viewMaterials(
    @CurrentAdmin() admin: AdminUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReasonDto,
  ) {
    return this.admin.viewMaterials(admin, id, dto.reason);
  }
}
