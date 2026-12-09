import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { UPDATE_BODY_MAX_LENGTH } from '@guestrole/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CreatorAuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { StrictBoolean } from '../../common/strict-boolean';
import { UpdateViewerService } from './update-viewer.service';
import type { UpdateAudience } from './entities/update.entity';
import { UpdatesService } from './updates.service';

export class AudienceRoleDto {
  @IsUUID()
  roleId!: string;

  /** Spot numbers; omit or null for every spot of the role. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  @Min(1, { each: true })
  spots?: number[] | null;
}

export class AudienceDto {
  @IsIn(['all', 'selected'])
  type!: 'all' | 'selected';

  @ValidateIf((o: AudienceDto) => o.type === 'selected')
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => AudienceRoleDto)
  roles?: AudienceRoleDto[];
}

export class UpdateMediaDto {
  @IsString()
  @MaxLength(60)
  mime!: string;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  sizeBytes!: number;
}

export class CreateUpdateDto {
  /** A fresh UUID per send click; resending it returns the same update. */
  @IsUUID()
  idempotencyKey!: string;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(UPDATE_BODY_MAX_LENGTH)
  body!: string;

  @ValidateNested()
  @Type(() => AudienceDto)
  audience!: AudienceDto;

  /** Required (true) when any recipient is a mystery gift recipient. */
  @IsOptional()
  @StrictBoolean()
  @IsBoolean()
  mysteryConfirmed?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateMediaDto)
  media?: UpdateMediaDto | null;
}

export class ConfirmUpdateMediaDto {
  /** Set when a gift was claimed after the update was created and the API asked for the confirmation. */
  @IsOptional()
  @StrictBoolean()
  @IsBoolean()
  mysteryConfirmed?: boolean;
}

/** C12 Cast updates (GR-22). Signed-in creator, own project only (another creator's answers 404). */
@Controller('projects/:projectId/updates')
@UseGuards(CreatorAuthGuard)
export class UpdatesController {
  constructor(private readonly updates: UpdatesService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.updates.list(user.creator.id, projectId);
  }

  /** Roles and spot numbers to pick from; never names or emails. */
  @Get('audience')
  audience(@CurrentUser() user: SessionUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.updates.audienceOptions(user.creator.id, projectId);
  }

  /** Text only: sends now (201). With `media`: answers a signed upload; then call `…/media/confirm`. */
  @Post()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  create(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateUpdateDto,
  ) {
    return this.updates.create(user.creator.id, projectId, {
      ...dto,
      audience: dto.audience as UpdateAudience,
    });
  }

  @Get(':updateId')
  get(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('updateId', ParseUUIDPipe) updateId: string,
  ) {
    return this.updates.get(user.creator.id, projectId, updateId);
  }

  @Post(':updateId/media/confirm')
  @HttpCode(200)
  confirmMedia(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('updateId', ParseUUIDPipe) updateId: string,
    @Body() dto: ConfirmUpdateMediaDto,
  ) {
    return this.updates.confirmMedia(user.creator.id, projectId, updateId, dto.mysteryConfirmed);
  }

  /** A 5-minute inline link to the update's media, for the history list. */
  @Get(':updateId/media')
  media(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('updateId', ParseUUIDPipe) updateId: string,
  ) {
    return this.updates.mediaUrl(user.creator.id, projectId, updateId);
  }
}

/** `/u/{token}`: the media viewer linked from P05 and P06. No account; the token is the credential. */
@Controller('u')
export class UpdateViewerController {
  constructor(private readonly viewer: UpdateViewerService) {}

  @Get(':token')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  view(@Param('token') token: string) {
    return this.viewer.view(token);
  }
}
