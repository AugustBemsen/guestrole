import { Controller, Get, UseGuards } from '@nestjs/common';
import { CreatorAuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { CreatorHomeService } from './creator-home.service';

/** C07 Home and the CM01 share link (GR-10). */
@Controller('creators/me/home')
@UseGuards(CreatorAuthGuard)
export class CreatorHomeController {
  constructor(private readonly home: CreatorHomeService) {}

  @Get()
  get(@CurrentUser() user: SessionUser) {
    return this.home.home(user.creator.id);
  }
}
