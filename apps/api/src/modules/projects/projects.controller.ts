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
import { CastingCloseService } from './casting-close.service';
import { ProjectCancelService } from './project-cancel.service';
import { ProjectEditorService } from './project-editor.service';
import {
  CancelProjectDto,
  ProjectFieldsDto,
  ReleaseEstimateChangeDto,
  ReleaseProjectDto,
} from './projects.dto';
import { ProjectReleaseService } from './project-release.service';
import { ProjectsHistoryService } from './projects-history.service';

/**
 * Project draft editor and publish gate (GR-9, C08 and C15). Signed-in
 * creator only; another creator's project answers 404. Roles are managed
 * under /projects/:projectId/roles and /roles/:roleId (GR-19).
 */
@Controller('projects')
@UseGuards(CreatorAuthGuard)
export class ProjectsController {
  constructor(
    private readonly editor: ProjectEditorService,
    private readonly close: CastingCloseService,
    private readonly cancelling: ProjectCancelService,
    private readonly releasing: ProjectReleaseService,
    private readonly history: ProjectsHistoryService,
  ) {}

  /** C09 Projects (GR-26): every project of the creator, newest first, with summary stats. */
  @Get()
  list(@CurrentUser() user: SessionUser) {
    return this.history.list(user.creator.id);
  }

  @Post()
  create(@CurrentUser() user: SessionUser, @Body() dto: ProjectFieldsDto) {
    return this.editor.create(user.creator.id, dto);
  }

  @Get(':projectId')
  get(@CurrentUser() user: SessionUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.editor.get(user.creator.id, projectId);
  }

  @Patch(':projectId')
  update(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: ProjectFieldsDto,
  ) {
    return this.editor.update(user.creator.id, projectId, dto);
  }

  /** CM06 (GR-36): move the release estimate of a live project, with a note to the cast (P07). */
  @Post(':projectId/release-estimate')
  @HttpCode(200)
  changeReleaseEstimate(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: ReleaseEstimateChangeDto,
  ) {
    return this.editor.changeReleaseEstimate(user.creator.id, projectId, dto);
  }

  /** CM06 history: every move of the estimate, newest first. */
  @Get(':projectId/release-estimate/changes')
  releaseEstimateChanges(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.editor.releaseEstimateChanges(user.creator.id, projectId);
  }

  /** The review section: every reason publish would fail, without trying. */
  @Get(':projectId/publish-check')
  publishCheck(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.editor.publishCheck(user.creator.id, projectId);
  }

  @Post(':projectId/publish')
  @HttpCode(200)
  publish(@CurrentUser() user: SessionUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.editor.publish(user.creator.id, projectId);
  }

  /** CM03: sold, pending checkouts, unclaimed gifts and incomplete materials before confirming (GR-23). */
  @Get(':projectId/finish-casting')
  finishPreview(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.close.preview(user.creator.id, projectId);
  }

  /** Finish casting now. Idempotent; answers the project in production. */
  @Post(':projectId/finish-casting')
  @HttpCode(200)
  async finishCasting(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    await this.close.finishByCreator(user.creator.id, projectId);
    return this.editor.get(user.creator.id, projectId);
  }

  /** CM05: paid orders and gifts affected and the refund totals, before the creator confirms (GR-24). */
  @Get(':projectId/cancel')
  cancelPreview(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.cancelling.preview(user.creator.id, projectId);
  }

  /** Cancel a live project: refunds every paid order. Idempotent; answers the cancelled project. */
  @Post(':projectId/cancel')
  @HttpCode(200)
  async cancel(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CancelProjectDto,
  ) {
    await this.cancelling.cancelByCreator(user.creator.id, projectId, dto.confirmTitle);
    return this.editor.get(user.creator.id, projectId);
  }

  /** CM04: who gets the release emails and what release closes (GR-25). */
  @Get(':projectId/release')
  releasePreview(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.releasing.preview(user.creator.id, projectId);
  }

  /** Release an in-production project: P09 to the cast, P10 to gift buyers, C-E10. Idempotent. */
  @Post(':projectId/release')
  @HttpCode(200)
  release(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: ReleaseProjectDto,
  ) {
    return this.releasing.release(user.creator.id, projectId, dto);
  }

  @Delete(':projectId')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    await this.editor.deleteDraft(user.creator.id, projectId);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':projectId/artwork/upload-url')
  artworkUpload(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: ArtworkUploadDto,
  ) {
    return this.editor.artworkUpload(user.creator.id, projectId, dto.mime, dto.sizeBytes);
  }

  @Post(':projectId/artwork')
  @HttpCode(200)
  confirmArtwork(
    @CurrentUser() user: SessionUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: ArtworkConfirmDto,
  ) {
    return this.editor.confirmArtwork(user.creator.id, projectId, dto.key);
  }
}
