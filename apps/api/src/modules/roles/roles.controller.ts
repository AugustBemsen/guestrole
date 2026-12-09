import { Throttle } from '@nestjs/throttler';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CreatorAuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { ArtworkConfirmDto, ArtworkUploadDto } from '../storage/public-images.dto';
import { AddSpotsDto, CreateRoleDto, UpdateRoleDto } from './roles.dto';
import { RolesService } from './roles.service';

/**
 * Studio role management (GR-19, screens C13 and CM08). Only the project's
 * creator; another creator's project or role answers 404.
 */
@Controller()
@UseGuards(CreatorAuthGuard)
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('projects/:projectId/roles')
  list(@CurrentUser() user: SessionUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.roles.list(user.creator.id, projectId);
  }

  @Post('projects/:projectId/roles')
  create(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateRoleDto,
  ) {
    return this.roles.create(user.creator.id, projectId, dto);
  }

  @Patch('roles/:roleId')
  update(
    @CurrentUser() user: SessionUser,
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.roles.update(user.creator.id, roleId, dto);
  }

  @Post('roles/:roleId/spots')
  @HttpCode(200)
  addSpots(
    @CurrentUser() user: SessionUser,
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @Body() dto: AddSpotsDto,
  ) {
    return this.roles.addSpots(user.creator.id, roleId, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('roles/:roleId/artwork/upload-url')
  artworkUpload(
    @CurrentUser() user: SessionUser,
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @Body() dto: ArtworkUploadDto,
  ) {
    return this.roles.artworkUpload(user.creator.id, roleId, dto.mime, dto.sizeBytes);
  }

  @Post('roles/:roleId/artwork')
  @HttpCode(200)
  confirmArtwork(
    @CurrentUser() user: SessionUser,
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @Body() dto: ArtworkConfirmDto,
  ) {
    return this.roles.confirmArtwork(user.creator.id, roleId, dto.key);
  }

  @Delete('roles/:roleId')
  @HttpCode(204)
  async remove(@CurrentUser() user: SessionUser, @Param('roleId', ParseUUIDPipe) roleId: string) {
    await this.roles.remove(user.creator.id, roleId);
  }
}
