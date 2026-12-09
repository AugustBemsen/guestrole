import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AccountDeletionService } from './account-deletion.service';
import { CreatorAuthGuard, CurrentUser } from './auth.guard';
import type { SessionUser } from './auth.service';

/** C11 Settings: account deletion request (GR-26). */
@Controller('creators/me/account')
@UseGuards(CreatorAuthGuard, ThrottlerGuard)
export class AccountController {
  constructor(private readonly deletion: AccountDeletionService) {}

  /** What blocks a deletion request right now, and whether one was sent. */
  @Get('deletion')
  deletionStatus(@CurrentUser() user: SessionUser) {
    return this.deletion.status(user.id, user.creator.id);
  }

  /** 409 `deletion_blocked` with `blockers`; otherwise support is asked to delete the account. Idempotent. */
  @Post('deletion')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 3600_000 } })
  requestDeletion(@CurrentUser() user: SessionUser) {
    return this.deletion.request(user.id, user.creator.id);
  }
}
