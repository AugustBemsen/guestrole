import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CreatorAuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { ConnectService } from './connect.service';

/**
 * Stripe Connect onboarding for the signed-in creator (GR-8). Studio redirects
 * the browser to the returned `url`; Stripe sends it back to
 * /studio/stripe/return (which calls sync) or /studio/stripe/refresh (which calls refresh).
 */
@Controller('stripe/connect')
@UseGuards(CreatorAuthGuard)
export class ConnectController {
  constructor(private readonly connect: ConnectService) {}

  @Post('start')
  @HttpCode(200)
  start(@CurrentUser() user: SessionUser) {
    return this.connect.start(user.creator.id);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@CurrentUser() user: SessionUser) {
    return this.connect.refreshLink(user.creator.id);
  }

  @Post('sync')
  @HttpCode(200)
  sync(@CurrentUser() user: SessionUser) {
    return this.connect.sync(user.creator.id);
  }

  @Get('status')
  status(@CurrentUser() user: SessionUser) {
    return this.connect.status(user.creator.id);
  }

  @Post('dashboard')
  @HttpCode(200)
  dashboard(@CurrentUser() user: SessionUser) {
    return this.connect.dashboardLink(user.creator.id);
  }
}
