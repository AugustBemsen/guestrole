import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ARTWORK_MAX_BYTES,
  CONSENT_VERSION,
  type MaterialSlot,
  PaymentStatus,
  ProjectStatus,
  SpotState,
  STANDARD_PHOTO_SLOTS,
} from '@guestrole/shared';
import { DataSource, type EntityManager } from 'typeorm';
import { Project } from '../projects/entities/project.entity';
import { PublicImagesService } from '../storage/public-images.service';
import { slotsForRole } from '../participants/completeness';
import { normalizeExtras } from './role-extras';
import type { AddSpotsDto, CreateRoleDto, UpdateRoleDto } from './roles.dto';
import { Role } from './entities/role.entity';
import { Spot } from './entities/spot.entity';
import { addSpots, editRole, lockRoleForEdit } from './role-edit';

/** A role as Studio's roles list (C13) shows it. */
export interface RoleSummary {
  id: string;
  projectId: string;
  name: string;
  typeLabel: string | null;
  description: string | null;
  promisedAppearance: string | null;
  /** Shown to mystery gift recipients instead of the role (GR-30). */
  recipientDisclosure: string | null;
  priceCents: number;
  currency: string;
  totalSpots: number;
  artworkUrl: string | null;
  /** Creator-defined slots; the selfie and standard angles always come first in `slots`. */
  extras: MaterialSlot[];
  /** Every material slot a fan sees for this role, standard ones included. */
  slots: MaterialSlot[];
  /** Fan consent text version stamped on the role (set on create and again at publish). */
  consentVersion: string | null;
  locked: boolean;
  spots: { sold: number; reserved: number; available: number };
  /** No paid order and no live checkout: every field can change, or it can be deleted. */
  editable: boolean;
}

/** Statuses in which roles can be added, edited or deleted at all. */
const MANAGEABLE: readonly ProjectStatus[] = [ProjectStatus.Draft, ProjectStatus.CastingOpen];

/**
 * Role management for the project's creator (GR-19). Every write takes the
 * role row FOR UPDATE (role-edit.ts), the same row checkout holds FOR SHARE,
 * so an edit and a reservation never interleave (GR-17 harness).
 */
@Injectable()
export class RolesService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly images: PublicImagesService,
  ) {}

  async list(creatorId: string, projectId: string): Promise<RoleSummary[]> {
    await this.ownedProject(this.db.manager, creatorId, projectId);
    const roles = await this.db.getRepository(Role).find({
      where: { projectId },
      order: { createdAt: 'ASC' },
    });
    return Promise.all(roles.map((r) => this.summary(this.db.manager, r)));
  }

  async create(creatorId: string, projectId: string, dto: CreateRoleDto): Promise<RoleSummary> {
    return this.db.transaction(async (em) => {
      const project = await this.ownedProject(em, creatorId, projectId, true);
      this.assertManageable(project);
      const role = await em.save(Role, {
        projectId,
        name: dto.name,
        typeLabel: dto.typeLabel ?? null,
        description: dto.description ?? null,
        promisedAppearance: dto.promisedAppearance ?? null,
        recipientDisclosure: dto.recipientDisclosure ?? null,
        priceCents: dto.priceCents,
        totalSpots: dto.totalSpots,
        extras: dto.extras ? normalizeExtras(dto.extras) : [],
        consentVersion: CONSENT_VERSION,
      });
      await em.insert(
        Spot,
        Array.from({ length: dto.totalSpots }, (_, i) => ({
          roleId: role.id,
          spotNumber: i + 1,
          state: SpotState.Available,
        })),
      );
      return this.summary(em, role);
    });
  }

  async update(creatorId: string, roleId: string, dto: UpdateRoleDto): Promise<RoleSummary> {
    return this.db.transaction(async (em) => {
      const project = await this.projectOfRole(em, creatorId, roleId);
      this.assertManageable(project);
      const { extras, ...fields } = dto;
      const previous =
        extras !== undefined ? slotsForRole(await em.findOneByOrFail(Role, { id: roleId })) : [];
      const role = await editRole(em, roleId, {
        ...fields,
        ...(extras !== undefined ? { extras: normalizeExtras(extras, previous) } : {}),
      });
      return this.summary(em, role);
    });
  }

  async addSpots(creatorId: string, roleId: string, dto: AddSpotsDto): Promise<RoleSummary> {
    return this.db.transaction(async (em) => {
      await this.projectOfRole(em, creatorId, roleId);
      const role = await addSpots(em, roleId, dto.count);
      return this.summary(em, role);
    });
  }

  /** Signed upload for role artwork; confirm with confirmArtwork. */
  async artworkUpload(creatorId: string, roleId: string, mime: string, sizeBytes: number) {
    await this.projectOfRole(this.db.manager, creatorId, roleId);
    return this.images.signUpload(rolePrefix(roleId), mime, sizeBytes);
  }

  /** Same rules as any role edit: not on a locked or reserved role. */
  async confirmArtwork(creatorId: string, roleId: string, key: string): Promise<RoleSummary> {
    // Ownership first: verify deletes a bad upload, which only the owner may cause.
    await this.projectOfRole(this.db.manager, creatorId, roleId);
    await this.images.verify(rolePrefix(roleId), key, ARTWORK_MAX_BYTES);
    let before: string | null = null;
    const summary = await this.db.transaction(async (em) => {
      const project = await this.projectOfRole(em, creatorId, roleId);
      this.assertManageable(project);
      before = await this.artworkKey(em, roleId);
      const role = await editRole(em, roleId, { artworkKey: key });
      return this.summary(em, role);
    });
    if (before !== key) await this.images.remove(before, roleId);
    return summary;
  }

  /** CM08: soft-deletes an unsold, unreserved role and removes its unused spots. */
  async remove(creatorId: string, roleId: string): Promise<void> {
    await this.db.transaction(async (em) => {
      const project = await this.projectOfRole(em, creatorId, roleId, true);
      this.assertManageable(project);
      await lockRoleForEdit(em, roleId);
      if (project.status === ProjectStatus.CastingOpen) {
        const others = await em.getRepository(Role).countBy({ projectId: project.id });
        if (others <= 1) {
          throw new ConflictException({
            error: 'last_role',
            message: 'A live project needs at least one role.',
          });
        }
      }
      // Spots an old expired checkout points at stay for history; the role is gone either way.
      await em.query(
        `DELETE FROM "spots" s WHERE s."role_id" = $1
           AND NOT EXISTS (SELECT 1 FROM "orders" o WHERE o."spot_id" = s."id")`,
        [roleId],
      );
      await em.softDelete(Role, roleId);
    });
  }

  private async summary(em: EntityManager, role: Role): Promise<RoleSummary> {
    const rows: { state: SpotState; n: number }[] = await em.query(
      `SELECT "state", count(*)::int AS n FROM "spots" WHERE "role_id" = $1 GROUP BY "state"`,
      [role.id],
    );
    const artworkKey = await this.artworkKey(em, role.id);
    const count = (state: SpotState) => rows.find((r) => r.state === state)?.n ?? 0;
    const [{ live }] = await em.query(
      `SELECT count(*)::int AS live FROM "orders"
        WHERE "role_id" = $1 AND "payment_status" IN ($2, $3) AND "needs_refund" = false`,
      [role.id, PaymentStatus.Pending, PaymentStatus.Paid],
    );
    return {
      id: role.id,
      projectId: role.projectId,
      name: role.name,
      typeLabel: role.typeLabel,
      description: role.description,
      promisedAppearance: role.promisedAppearance,
      recipientDisclosure: role.recipientDisclosure,
      priceCents: role.priceCents,
      currency: role.currency,
      totalSpots: role.totalSpots,
      artworkUrl: this.images.url(artworkKey),
      extras: slotsForRole(role).slice(STANDARD_PHOTO_SLOTS.length),
      slots: slotsForRole(role),
      consentVersion: role.consentVersion,
      locked: role.locked,
      spots: {
        sold: count(SpotState.Sold),
        reserved: count(SpotState.Reserved),
        available: count(SpotState.Available),
      },
      editable: !role.locked && live === 0,
    };
  }

  private async artworkKey(em: EntityManager, roleId: string): Promise<string | null> {
    const row = await em
      .getRepository(Role)
      .createQueryBuilder('r')
      .select('r.id')
      .addSelect('r.artworkKey')
      .where('r.id = :roleId', { roleId })
      .withDeleted()
      .getOne();
    return row?.artworkKey ?? null;
  }

  private async ownedProject(
    em: EntityManager,
    creatorId: string,
    projectId: string,
    lock = false,
  ): Promise<Project> {
    const qb = em.getRepository(Project).createQueryBuilder('p').where('p.id = :projectId', {
      projectId,
    });
    if (lock) qb.setLock('pessimistic_write');
    const project = await qb.getOne();
    if (!project) throw new NotFoundException('Project not found');
    // Another creator's project looks the same as a missing one.
    if (project.creatorId !== creatorId) throw new NotFoundException('Project not found');
    return project;
  }

  private async projectOfRole(
    em: EntityManager,
    creatorId: string,
    roleId: string,
    lock = false,
  ): Promise<Project> {
    const role = await em.findOne(Role, {
      where: { id: roleId },
      select: { id: true, projectId: true },
    });
    if (!role) throw new NotFoundException('Role not found');
    return this.ownedProject(em, creatorId, role.projectId, lock).catch(() => {
      throw new NotFoundException('Role not found');
    });
  }

  private assertManageable(project: Project) {
    if (!MANAGEABLE.includes(project.status)) {
      throw new ConflictException({
        error: 'casting_closed',
        message: 'Roles can only change while the project is a draft or casting is open.',
      });
    }
  }
}

const rolePrefix = (roleId: string) => `pa/roles/${roleId}`;
