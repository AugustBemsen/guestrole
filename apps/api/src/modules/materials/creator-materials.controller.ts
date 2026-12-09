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
import { REPLACEMENT_REASON_MAX_LENGTH } from '@guestrole/shared';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CreatorAuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { CreatorMaterialsService } from './creator-materials.service';
import { MaterialExportsService } from './material-exports.service';
import { ReplacementsService } from './replacements.service';

export class CreateExportDto {
  /** Omit for the whole project. */
  @IsOptional()
  @IsUUID()
  roleId?: string;
}

/** CM02: the slots to replace (or add) and why. */
export class ReplacementRequestDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Matches(/^[a-z0-9_]{1,40}$/, { each: true })
  slots!: string[];

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(REPLACEMENT_REASON_MAX_LENGTH)
  reason!: string;
}

/**
 * C14 Cast materials (GR-20). Signed-in creator, own project only (another
 * creator's project answers 404); a cancelled project answers 409.
 */
@Controller('projects/:projectId/materials')
@UseGuards(CreatorAuthGuard)
export class CreatorMaterialsController {
  constructor(
    private readonly materials: CreatorMaterialsService,
    private readonly exportsService: MaterialExportsService,
    private readonly replacements: ReplacementsService,
  ) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.materials.list(user.creator.id, projectId);
  }

  /** One file: a 5-minute attachment link. Clears the file's New badge. */
  @Get(':materialId/download')
  download(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('materialId', ParseUUIDPipe) materialId: string,
  ) {
    return this.materials.download(user.creator.id, projectId, materialId);
  }

  /** The creator opened a cast member's card: clears their New badges. */
  @Post('cast/:participantId/seen')
  @HttpCode(200)
  seen(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('participantId', ParseUUIDPipe) participantId: string,
  ) {
    return this.materials.markSeen(user.creator.id, projectId, participantId);
  }

  /** CM02 (GR-21): ask a cast member to replace or add specific files. 409 if one is already open. */
  @Post('cast/:participantId/replacements')
  requestReplacement(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('participantId', ParseUUIDPipe) participantId: string,
    @Body() dto: ReplacementRequestDto,
  ) {
    return this.replacements.request(user.creator.id, projectId, participantId, dto);
  }

  /** Start a ZIP of the project or one role; poll the export until `ready`. */
  @Post('exports')
  @HttpCode(202)
  createExport(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateExportDto,
  ) {
    return this.exportsService.request(user.creator.id, projectId, dto.roleId ?? null);
  }

  /** The export; while ready it carries a fresh 15-minute download link. */
  @Get('exports/:exportId')
  getExport(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('exportId', ParseUUIDPipe) exportId: string,
  ) {
    return this.exportsService.get(user.creator.id, projectId, exportId);
  }
}
