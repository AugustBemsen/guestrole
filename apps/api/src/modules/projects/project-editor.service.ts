import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ACTIVE_PROJECT_STATUSES,
  ARTWORK_MAX_BYTES,
  PROJECT_FIELDS_EDITABLE_IN_PRODUCTION,
  PROJECT_FIELDS_EDITABLE_WHEN_LIVE,
  ProjectStatus,
} from '@guestrole/shared';
import { DataSource, type EntityManager, In, Not, QueryFailedError } from 'typeorm';
import { featureOn } from '../../common/features';
import { ProjectEvent, recordEvent } from '../events/domain-events';
import { assertNoMysteryRoleNamed, mysteryRoleNames } from '../gifts/secrecy';
import { type RoleSummary, RolesService } from '../roles/roles.service';
import { PublicImagesService } from '../storage/public-images.service';
import { Project, type ProjectDisclosures } from './entities/project.entity';
import { ReleaseEstimateChange } from './entities/release-estimate-change.entity';
import type { PublishBlocker } from './lifecycle.errors';
import { ProjectLifecycleService } from './project-lifecycle.service';
import type { ProjectFieldsDto, ReleaseEstimateChangeDto } from './projects.dto';

/** Field names the editor uses (and `editableFields` lists). */
export type ProjectField =
  | 'type'
  | 'title'
  | 'description'
  | 'artwork'
  | 'previewUrl'
  | 'closesAt'
  | 'releaseEstimate'
  | 'disclosures';

const ALL_FIELDS: readonly ProjectField[] = [
  'type',
  'title',
  'description',
  'artwork',
  'previewUrl',
  'closesAt',
  'releaseEstimate',
  'disclosures',
];

/** C08 / C15 view of the creator's own project. */
export interface ProjectDetail {
  id: string;
  /** Public id in fan links, `/{slug}/{shortId}` (GR-11). */
  shortId: string;
  status: ProjectStatus;
  type: string | null;
  title: string | null;
  description: string | null;
  artworkUrl: string | null;
  previewUrl: string | null;
  closesAt: string | null;
  /** `YYYY-MM`. */
  releaseEstimate: string | null;
  /** The estimate at publish; a later change is a delay fans hear about. */
  releaseEstimateOriginal: string | null;
  disclosures: { aiGeneration: true; modelTraining: boolean | null };
  publishedAt: string | null;
  closedAt: string | null;
  /** Set once the project is cancelled (GR-24). */
  cancelledAt: string | null;
  /** Fields the editor may change in this status; empty once casting is closed. */
  editableFields: ProjectField[];
  roles: RoleSummary[];
  createdAt: string;
  updatedAt: string;
}

/** One move of the release estimate (GR-36), as the creator sees it in CM06. */
export interface ReleaseEstimateChangeView {
  id: string;
  /** `YYYY-MM`, null if the project had none. */
  from: string | null;
  /** `YYYY-MM`. */
  to: string;
  note: string;
  createdAt: string;
}

export interface PublishCheck {
  ready: boolean;
  reasons: PublishBlocker[];
}

const PG_UNIQUE_VIOLATION = '23505';
const month = (date: string | null) => date?.slice(0, 7) ?? null;
const currentMonth = () => new Date().toISOString().slice(0, 7);

/**
 * The project draft editor and publish gate for its creator (GR-9, C08 and
 * C15). Status changes go through ProjectLifecycleService. Another creator's
 * project answers 404.
 */
@Injectable()
export class ProjectEditorService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly lifecycle: ProjectLifecycleService,
    private readonly roles: RolesService,
    private readonly images: PublicImagesService,
  ) {}

  /** Starts a draft. One active project per creator (draft included), enforced by a unique index. */
  async create(creatorId: string, dto: ProjectFieldsDto): Promise<ProjectDetail> {
    let id: string;
    try {
      id = await this.db.transaction(async (em) => {
        await this.assertNoOtherActive(em, creatorId, null);
        const project = em.create(Project, {
          creatorId,
          status: ProjectStatus.Draft,
          disclosures: { aiGeneration: true },
        });
        this.apply(project, dto, ProjectStatus.Draft);
        await em.save(project);
        return project.id;
      });
    } catch (err) {
      if (isUniqueViolation(err, 'UQ_projects_one_active_per_creator')) {
        // A second tab created one a moment ago.
        throw (await this.otherActiveError(this.db.manager, creatorId, null)) ?? err;
      }
      throw err;
    }
    return this.get(creatorId, id);
  }

  async get(creatorId: string, projectId: string): Promise<ProjectDetail> {
    const project = await this.owned(this.db.manager, creatorId, projectId);
    return this.detail(project);
  }

  /**
   * Autosave and C15 edits. A draft takes any field. While casting is open
   * only description, artwork and release estimate change, and closing time
   * can only move later; a locked field sent with its current value is fine
   * (the editor sends the whole form), a changed one answers 409 field_locked.
   */
  async update(creatorId: string, projectId: string, dto: ProjectFieldsDto) {
    await this.db.transaction(async (em) => {
      const project = await this.owned(em, creatorId, projectId, true);
      if (project.status === ProjectStatus.CastingOpen) this.checkLiveEdit(project, dto);
      else if (project.status === ProjectStatus.InProduction)
        this.checkProductionEdit(project, dto);
      else if (project.status !== ProjectStatus.Draft) throw notEditable(project.status);
      const from = month(project.releaseEstimateCurrent);
      this.apply(project, dto, project.status);
      await em.save(project);
      const to = month(project.releaseEstimateCurrent);
      if (project.status !== ProjectStatus.Draft && to && to !== from) {
        // A live estimate never moves silently (GR-36): the cast gets the note in P07.
        const note = dto.estimateChangeReason?.trim();
        if (!note) {
          throw new UnprocessableEntityException({
            error: 'invalid_field',
            field: 'estimateChangeReason',
            message: 'Add a note to your cast about the new release estimate.',
          });
        }
        await this.recordEstimateChange(em, project, from, to, note);
      }
    });
    return this.get(creatorId, projectId);
  }

  /**
   * CM06 (GR-36): move a live project's release estimate. Only `release_estimate_current` changes; the
   * original stays what fans bought into. Must differ from the current month, not be in the past nor before
   * casting closes, and carry a note (1 to 500 characters, no mystery role name). Answers the project.
   */
  async changeReleaseEstimate(
    creatorId: string,
    projectId: string,
    dto: ReleaseEstimateChangeDto,
  ): Promise<ProjectDetail> {
    await this.db.transaction(async (em) => {
      const project = await this.owned(em, creatorId, projectId, true);
      if (
        project.status !== ProjectStatus.CastingOpen &&
        project.status !== ProjectStatus.InProduction
      ) {
        throw notEditable(project.status);
      }
      const from = month(project.releaseEstimateCurrent);
      if (dto.releaseEstimate === from) {
        throw new UnprocessableEntityException({
          error: 'estimate_unchanged',
          field: 'releaseEstimate',
          message: 'Pick a month other than the current estimate.',
        });
      }
      const note = dto.note.trim();
      if (!note) {
        throw new UnprocessableEntityException({
          error: 'invalid_field',
          field: 'note',
          message: 'Add a note to your cast about the new release estimate.',
        });
      }
      this.apply(project, { releaseEstimate: dto.releaseEstimate }, project.status);
      await em.save(project);
      await this.recordEstimateChange(em, project, from, dto.releaseEstimate, note);
    });
    return this.get(creatorId, projectId);
  }

  /** CM06 history, newest first. */
  async releaseEstimateChanges(
    creatorId: string,
    projectId: string,
  ): Promise<ReleaseEstimateChangeView[]> {
    await this.owned(this.db.manager, creatorId, projectId);
    const rows = await this.db.getRepository(ReleaseEstimateChange).find({
      where: { projectId },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    return rows.map((r) => ({
      id: r.id,
      from: month(r.fromMonth),
      to: month(r.toMonth)!,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** History row plus the P07 event, in the caller's transaction (the project row is locked). */
  private async recordEstimateChange(
    em: EntityManager,
    project: Project,
    from: string | null,
    to: string,
    note: string,
  ) {
    assertNoMysteryRoleNamed([note], await mysteryRoleNames(em, project.id));
    const change = await em.save(ReleaseEstimateChange, {
      projectId: project.id,
      fromMonth: from ? `${from}-01` : null,
      toMonth: `${to}-01`,
      note,
    });
    // P07 to the cast after commit (GR-27), keyed by the change (GR-36).
    await recordEvent(em, ProjectEvent.EstimateChanged, 'project', project.id, {
      changeId: change.id,
      from,
      to,
      reason: note,
    });
  }

  async publishCheck(creatorId: string, projectId: string): Promise<PublishCheck> {
    const project = await this.owned(this.db.manager, creatorId, projectId);
    if (project.status !== ProjectStatus.Draft) return { ready: false, reasons: [] };
    const reasons = await this.lifecycle.publishBlockers(this.db.manager, project);
    return { ready: reasons.length === 0, reasons };
  }

  /** Runs lifecycle.publish: 422 PublishBlocked with every reason, or the live project. */
  async publish(creatorId: string, projectId: string): Promise<ProjectDetail> {
    await this.owned(this.db.manager, creatorId, projectId);
    await this.lifecycle.publish(projectId, 'creator');
    return this.get(creatorId, projectId);
  }

  /** CM07. Drafts only (409 otherwise); the project's and its roles' artwork files go with it (GR-24). */
  async deleteDraft(creatorId: string, projectId: string): Promise<void> {
    await this.owned(this.db.manager, creatorId, projectId);
    const roleArtwork: { id: string; key: string }[] = await this.db.query(
      `SELECT "id", "artwork_key" AS "key" FROM "roles" WHERE "project_id" = $1 AND "artwork_key" IS NOT NULL`,
      [projectId],
    );
    const artworkKey = await this.artworkKey(this.db.manager, projectId);
    await this.lifecycle.deleteDraft(projectId, 'creator');
    // After commit: a failed delete leaves a harmless public file, never a broken draft.
    await this.images.remove(artworkKey, projectId);
    for (const role of roleArtwork) await this.images.remove(role.key, role.id);
  }

  async artworkUpload(creatorId: string, projectId: string, mime: string, sizeBytes: number) {
    const project = await this.owned(this.db.manager, creatorId, projectId);
    if (!this.editableFields(project.status).includes('artwork')) {
      throw notEditable(project.status);
    }
    return this.images.signUpload(projectPrefix(projectId), mime, sizeBytes);
  }

  async confirmArtwork(creatorId: string, projectId: string, key: string): Promise<ProjectDetail> {
    // Ownership first: verify deletes a bad upload, which only the owner may cause.
    await this.owned(this.db.manager, creatorId, projectId);
    await this.images.verify(projectPrefix(projectId), key, ARTWORK_MAX_BYTES);
    const before = await this.db.transaction(async (em) => {
      const project = await this.owned(em, creatorId, projectId, true);
      if (!this.editableFields(project.status).includes('artwork')) {
        throw notEditable(project.status);
      }
      const old = await this.artworkKey(em, projectId);
      await em.update(Project, projectId, { artworkKey: key });
      return old;
    });
    if (before !== key) await this.images.remove(before, projectId);
    return this.get(creatorId, projectId);
  }

  private apply(project: Project, dto: ProjectFieldsDto, status: ProjectStatus) {
    if (dto.previewUrl && !featureOn('previewVideo')) {
      throw new BadRequestException({
        error: 'feature_disabled',
        message: 'Preview videos are not available yet.',
      });
    }
    const before = { release: month(project.releaseEstimateCurrent), closesAt: project.closesAt };
    if (dto.type !== undefined) project.type = dto.type;
    if (dto.title !== undefined) project.title = dto.title;
    if (dto.description !== undefined) project.description = dto.description || null;
    if (dto.previewUrl !== undefined) project.previewUrl = dto.previewUrl;
    if (dto.closesAt !== undefined) {
      project.closesAt = dto.closesAt === null ? null : new Date(dto.closesAt);
    }
    if (dto.releaseEstimate !== undefined) {
      project.releaseEstimateCurrent = dto.releaseEstimate ? `${dto.releaseEstimate}-01` : null;
    }
    if (dto.disclosures !== undefined) {
      project.disclosures = {
        ...project.disclosures,
        aiGeneration: true,
        modelTraining: dto.disclosures.modelTraining,
      } satisfies ProjectDisclosures;
    }
    // A live project's dates must make sense as soon as they change; a draft's are checked at publish.
    const release = month(project.releaseEstimateCurrent);
    const datesChanged =
      release !== before.release || project.closesAt?.getTime() !== before.closesAt?.getTime();
    const live = status === ProjectStatus.CastingOpen || status === ProjectStatus.InProduction;
    if (live && datesChanged) {
      if (!release) throw invalid('releaseEstimate', 'A live project needs a release estimate.');
      if (release !== before.release && release < currentMonth()) {
        throw invalid('releaseEstimate', 'The release estimate is in the past.');
      }
      if (project.closesAt && release < project.closesAt.toISOString().slice(0, 7)) {
        throw invalid('releaseEstimate', 'The release estimate is before casting closes.');
      }
    }
  }

  /** In production only the release estimate can move (GR-27). */
  private checkProductionEdit(project: Project, dto: ProjectFieldsDto) {
    const changed: ProjectField[] = [];
    if (dto.type !== undefined && dto.type !== project.type) changed.push('type');
    if (dto.title !== undefined && dto.title !== project.title) changed.push('title');
    if (dto.description !== undefined && (dto.description || null) !== project.description) {
      changed.push('description');
    }
    if (dto.previewUrl !== undefined && dto.previewUrl !== project.previewUrl) {
      changed.push('previewUrl');
    }
    if (
      dto.closesAt !== undefined &&
      (dto.closesAt === null ? null : new Date(dto.closesAt).getTime()) !==
        (project.closesAt?.getTime() ?? null)
    ) {
      changed.push('closesAt');
    }
    if (
      dto.disclosures !== undefined &&
      dto.disclosures.modelTraining !== project.disclosures?.modelTraining
    ) {
      changed.push('disclosures');
    }
    if (changed.length) {
      throw new ConflictException({
        error: 'field_locked',
        message: 'In production, only the release estimate can change.',
        fields: changed,
      });
    }
  }

  /** Throws for anything a live project can't change. */
  private checkLiveEdit(project: Project, dto: ProjectFieldsDto) {
    const changed: ProjectField[] = [];
    if (dto.type !== undefined && dto.type !== project.type) changed.push('type');
    if (dto.title !== undefined && dto.title !== project.title) changed.push('title');
    if (dto.previewUrl !== undefined && dto.previewUrl !== project.previewUrl) {
      changed.push('previewUrl');
    }
    if (
      dto.disclosures !== undefined &&
      dto.disclosures.modelTraining !== project.disclosures?.modelTraining
    ) {
      changed.push('disclosures');
    }
    if (changed.length) {
      throw new ConflictException({
        error: 'field_locked',
        message: 'These fields can no longer change now that casting is open.',
        fields: changed,
      });
    }
    if (dto.closesAt !== undefined) {
      const next = dto.closesAt === null ? null : new Date(dto.closesAt);
      const current = project.closesAt;
      if (!next || (current && next.getTime() < current.getTime())) {
        throw new ConflictException({
          error: 'closes_at_shortened',
          message: 'Casting can be extended but not shortened.',
        });
      }
      if (next.getTime() !== current?.getTime() && next.getTime() <= Date.now()) {
        throw invalid('closesAt', 'The closing time is in the past.');
      }
    }
  }

  private editableFields(status: ProjectStatus): ProjectField[] {
    if (status === ProjectStatus.Draft) return [...ALL_FIELDS];
    if (status === ProjectStatus.CastingOpen) return [...PROJECT_FIELDS_EDITABLE_WHEN_LIVE];
    if (status === ProjectStatus.InProduction) return [...PROJECT_FIELDS_EDITABLE_IN_PRODUCTION];
    return [];
  }

  private async detail(project: Project): Promise<ProjectDetail> {
    const artworkKey = await this.artworkKey(this.db.manager, project.id);
    return {
      id: project.id,
      shortId: project.shortId,
      status: project.status,
      type: project.type,
      title: project.title,
      description: project.description,
      artworkUrl: this.images.url(artworkKey),
      previewUrl: project.previewUrl,
      closesAt: project.closesAt?.toISOString() ?? null,
      releaseEstimate: month(project.releaseEstimateCurrent),
      releaseEstimateOriginal: month(project.releaseEstimateOriginal),
      disclosures: {
        aiGeneration: true,
        modelTraining:
          typeof project.disclosures?.modelTraining === 'boolean'
            ? project.disclosures.modelTraining
            : null,
      },
      publishedAt: project.publishedAt?.toISOString() ?? null,
      closedAt: project.closedAt?.toISOString() ?? null,
      cancelledAt: project.cancelledAt?.toISOString() ?? null,
      editableFields: this.editableFields(project.status),
      roles: await this.roles.list(project.creatorId, project.id),
      createdAt: project.createdAt.toISOString(),
      updatedAt: project.updatedAt.toISOString(),
    };
  }

  private async owned(
    em: EntityManager,
    creatorId: string,
    projectId: string,
    lock = false,
  ): Promise<Project> {
    const qb = em
      .getRepository(Project)
      .createQueryBuilder('p')
      .where('p.id = :projectId', { projectId });
    if (lock) qb.setLock('pessimistic_write');
    const project = await qb.getOne();
    // Another creator's project looks the same as a missing one.
    if (!project || project.creatorId !== creatorId) {
      throw new NotFoundException('Project not found');
    }
    return project;
  }

  private async artworkKey(em: EntityManager, projectId: string): Promise<string | null> {
    const row = await em
      .getRepository(Project)
      .createQueryBuilder('p')
      .select('p.id')
      .addSelect('p.artworkKey')
      .where('p.id = :projectId', { projectId })
      .getOne();
    return row?.artworkKey ?? null;
  }

  private async assertNoOtherActive(em: EntityManager, creatorId: string, exceptId: string | null) {
    const error = await this.otherActiveError(em, creatorId, exceptId);
    if (error) throw error;
  }

  private async otherActiveError(em: EntityManager, creatorId: string, exceptId: string | null) {
    const other = await em.getRepository(Project).findOne({
      select: { id: true, status: true },
      where: {
        creatorId,
        status: In([...ACTIVE_PROJECT_STATUSES]),
        ...(exceptId ? { id: Not(exceptId) } : {}),
      },
    });
    if (!other) return null;
    return new ConflictException({
      error: 'other_active_project',
      message: 'You already have an active project. Finish or release it before starting another.',
      projectId: other.id,
      status: other.status,
    });
  }
}

const projectPrefix = (projectId: string) => `pa/projects/${projectId}`;

function notEditable(status: ProjectStatus) {
  return new ConflictException({
    error: 'project_not_editable',
    message: 'This project can no longer be edited.',
    status,
  });
}

function invalid(field: ProjectField, message: string) {
  return new UnprocessableEntityException({ error: 'invalid_field', field, message });
}

function isUniqueViolation(err: unknown, constraint: string) {
  return (
    err instanceof QueryFailedError &&
    (err as { code?: string }).code === PG_UNIQUE_VIOLATION &&
    (err as { constraint?: string }).constraint === constraint
  );
}
