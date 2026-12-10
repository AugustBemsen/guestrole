import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CreatorAuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { AvatarConfirmDto, AvatarUploadDto, SlugQueryDto, UpdateProfileDto } from './profile.dto';
import { ProfileService } from './profile.service';

/** The signed-in creator's own profile (GR-7, C06 and C11). */
@Controller()
@UseGuards(CreatorAuthGuard)
export class ProfileController {
  constructor(private readonly profile: ProfileService) {}

  @Get('creators/me/profile')
  get(@CurrentUser() user: SessionUser) {
    return this.profile.get(user.creator.id);
  }

  @Put('creators/me/profile')
  update(@CurrentUser() user: SessionUser, @Body() dto: UpdateProfileDto) {
    return this.profile.update(user.creator.id, dto);
  }

  /** Live availability for C06 (debounce 300 ms on the client). */
  @Get('slug-available')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  slugAvailable(@CurrentUser() user: SessionUser, @Query() query: SlugQueryDto) {
    return this.profile.slugAvailability(user.creator.id, query.slug);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('creators/me/avatar/upload-url')
  avatarUpload(@CurrentUser() user: SessionUser, @Body() dto: AvatarUploadDto) {
    return this.profile.avatarUpload(user.creator.id, dto.mime, dto.sizeBytes);
  }

  @Post('creators/me/avatar')
  @HttpCode(200)
  confirmAvatar(@CurrentUser() user: SessionUser, @Body() dto: AvatarConfirmDto) {
    return this.profile.confirmAvatar(user.creator.id, dto.key);
  }

  @Delete('creators/me/avatar')
  removeAvatar(@CurrentUser() user: SessionUser) {
    return this.profile.removeAvatar(user.creator.id);
  }
}
