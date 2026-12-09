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

  @Delete('roles/:roleId')
  @HttpCode(204)
  async remove(@CurrentUser() user: SessionUser, @Param('roleId', ParseUUIDPipe) roleId: string) {
    await this.roles.remove(user.creator.id, roleId);
  }
}
