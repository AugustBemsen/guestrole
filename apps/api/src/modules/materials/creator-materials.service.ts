import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DOWNLOAD_URL_TTL_SECONDS, type MediaKind, ProjectStatus } from '@guestrole/shared';
import { DataSource } from 'typeorm';
import { Project } from '../projects/entities/project.entity';
import { StorageService } from '../storage/storage.service';
import {
  type CastMaterialRow,
  type CastMemberRow,
  castMaterials,
  castMembers,
  firstName,
  materialFileName,
  slotsOf,
} from './cast-materials';
import { Material } from './entities/material.entity';

/** C14 variants: available (all cast complete), outstanding (someone owes materials), empty (no paid cast). */
export type MaterialsVariant = 'available' | 'outstanding' | 'empty';

export interface MaterialFileView {
  id: string;
  version: number;
  mime: string;
  sizeBytes: number;
  /** 5-minute signed thumbnail (photos with a preview); null otherwise. */
  previewUrl: string | null;
  /** Voice (GR-38): 5-minute signed URL to play the recording in C14; null for photos. */
  playUrl: string | null;
  /** Voice (GR-38): length in milliseconds; null for photos. */
  durationMs: number | null;
  replacementState: string | null;
  /** Added or replaced after the cast member paid, not opened by the creator yet. */
  isNew: boolean;
  uploadedAt: string;
  fileName: string;
}

export interface MaterialSlotView {
  slot: string;
  label: string;
  kind: MediaKind;
  required: boolean;
  /** Null: not provided (an optional slot) or missing (a required one, see `outstanding`). */
  file: MaterialFileView | null;
}

export interface CastMemberView {
  participantId: string;
  /** First name only. Never the full name or email. */
  firstName: string | null;
  spotNumber: number;
  /** For example `Villain #2`. */
  label: string;
  isGift: boolean;
  materialsStatus: string;
  openReplacement: boolean;
  /** Incomplete materials or an open replacement request. */
  outstanding: boolean;
  hasNew: boolean;
  /** The open replacement request (GR-21), if any. */
  replacement: {
    id: string;
    slots: string[];
    reason: string | null;
    expiresAt: string | null;
  } | null;
  slots: MaterialSlotView[];
}

export interface RoleMaterialsView {
  roleId: string;
  name: string;
  /** The role was deleted after it sold; its cast stays. */
  deleted: boolean;
  members: CastMemberView[];
}

export interface ProjectMaterials {
  projectId: string;
  status: ProjectStatus;
  variant: MaterialsVariant;
  counts: { members: number; outstanding: number; files: number; new: number };
  roles: RoleMaterialsView[];
}

/**
 * C14 Cast materials for the creator (GR-20): the cast grouped by role and spot
 * with their current files. Who and what is visible is decided by the queries
 * in cast-materials.ts, never by the client.
 */
@Injectable()
export class CreatorMaterialsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly storage: StorageService,
  ) {}

  async list(creatorId: string, projectId: string): Promise<ProjectMaterials> {
    const project = await this.owned(creatorId, projectId);
    const members = await castMembers(this.db.manager, creatorId, projectId);
    const files = await castMaterials(
      this.db.manager,
      members.map((m) => m.participantId),
    );
    const byParticipant = new Map<string, Map<string, CastMaterialRow>>();
    for (const f of files) {
      const slots = byParticipant.get(f.participantId) ?? new Map<string, CastMaterialRow>();
      // Newest version wins should two ever be available at once.
      if (!slots.has(f.slot)) slots.set(f.slot, f);
      byParticipant.set(f.participantId, slots);
    }

    const openRequests: {
      id: string;
      participantId: string;
      slots: string[];
      reason: string | null;
      expiresAt: Date | null;
    }[] = members.length
      ? await this.db.query(
          `SELECT "id", "participant_id" AS "participantId", "slots", "reason", "expires_at" AS "expiresAt"
               FROM "replacement_requests" WHERE "participant_id" = ANY($1::uuid[]) AND "status" = 'open'`,
          [members.map((m) => m.participantId)],
        )
      : [];
    const requestOf = new Map(openRequests.map((r) => [r.participantId, r]));

    const roles = new Map<string, RoleMaterialsView>();
    let fileCount = 0;
    let newCount = 0;
    for (const m of members) {
      const role =
        roles.get(m.roleId) ??
        ({
          roleId: m.roleId,
          name: m.roleName,
          deleted: m.roleDeleted,
          members: [],
        } as RoleMaterialsView);
      roles.set(m.roleId, role);
      const own = byParticipant.get(m.participantId) ?? new Map<string, CastMaterialRow>();
      const slots: MaterialSlotView[] = [];
      for (const s of slotsOf(m)) {
        const f = own.get(s.slot);
        slots.push({ ...s, file: f ? await this.fileView(m, f) : null });
      }
      // Files in slots the role no longer lists (an extra removed later) stay visible.
      for (const [slot, f] of own) {
        if (!slots.some((s) => s.slot === slot)) {
          slots.push({
            slot,
            label: slot,
            kind: kindOf(f.mime),
            required: false,
            file: await this.fileView(m, f),
          });
        }
      }
      // Selfie first (it is the first standard slot), then the rest in the role's order.
      const filled = slots.filter((s) => s.file);
      fileCount += filled.length;
      const hasNew = filled.some((s) => s.file!.isNew);
      if (hasNew) newCount++;
      const outstanding = m.materialsStatus !== 'submitted' || m.openReplacement;
      role.members.push({
        participantId: m.participantId,
        firstName: firstName(m.name),
        spotNumber: m.spotNumber,
        label: `${m.roleName} #${m.spotNumber}`,
        isGift: m.isGift,
        materialsStatus: m.materialsStatus,
        openReplacement: m.openReplacement,
        outstanding,
        hasNew,
        replacement: requestOf.has(m.participantId)
          ? (({ id, slots: requested, reason, expiresAt }) => ({
              id,
              slots: requested,
              reason,
              expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
            }))(requestOf.get(m.participantId)!)
          : null,
        slots,
      });
    }
    const all = [...roles.values()].flatMap((r) => r.members);
    const outstanding = all.filter((m) => m.outstanding).length;
    return {
      projectId,
      status: project.status,
      variant: !all.length ? 'empty' : outstanding ? 'outstanding' : 'available',
      counts: { members: all.length, outstanding, files: fileCount, new: newCount },
      roles: [...roles.values()],
    };
  }

  /** One file as an attachment, 5-minute link, `{role}-{spot}-{slot}-v{version}.{ext}`. Clears its New badge. */
  async download(creatorId: string, projectId: string, materialId: string) {
    await this.owned(creatorId, projectId);
    const found = await this.findVisible(creatorId, projectId, materialId);
    if (!found) throw new NotFoundException('Material not found');
    const { member, file } = found;
    const url = await this.storage.signDownload(
      'private',
      file.objectKey,
      DOWNLOAD_URL_TTL_SECONDS,
      materialFileName(member.roleName, member.spotNumber, file),
    );
    if (file.newForCreator) {
      await this.db.getRepository(Material).update(file.id, { newForCreator: false });
    }
    return { url, expiresAt: new Date(Date.now() + DOWNLOAD_URL_TTL_SECONDS * 1000).toISOString() };
  }

  /** The creator opened a cast member's card: their files are no longer New. */
  async markSeen(
    creatorId: string,
    projectId: string,
    participantId: string,
  ): Promise<{ cleared: number }> {
    await this.owned(creatorId, projectId);
    const member = (await castMembers(this.db.manager, creatorId, projectId)).find(
      (m) => m.participantId === participantId,
    );
    if (!member) throw new NotFoundException('Cast member not found');
    const res = await this.db
      .getRepository(Material)
      .update({ participantId, newForCreator: true }, { newForCreator: false });
    return { cleared: res.affected ?? 0 };
  }

  private async findVisible(creatorId: string, projectId: string, materialId: string) {
    const [row]: { participantId: string }[] = await this.db.query(
      `SELECT "participant_id" AS "participantId" FROM "materials" WHERE "id" = $1`,
      [materialId],
    );
    if (!row) return null;
    const member = (await castMembers(this.db.manager, creatorId, projectId)).find(
      (m) => m.participantId === row.participantId,
    );
    if (!member) return null;
    const file = (await castMaterials(this.db.manager, [member.participantId])).find(
      (f) => f.id === materialId,
    );
    return file ? { member, file } : null;
  }

  private async fileView(m: CastMemberRow, f: CastMaterialRow): Promise<MaterialFileView> {
    return {
      id: f.id,
      version: f.version,
      mime: f.mime,
      sizeBytes: f.sizeBytes,
      previewUrl: f.previewKey
        ? await this.storage.signView('private', f.previewKey, DOWNLOAD_URL_TTL_SECONDS)
        : null,
      playUrl:
        kindOf(f.mime) === 'voice'
          ? await this.storage.signView('private', f.objectKey, DOWNLOAD_URL_TTL_SECONDS, f.mime)
          : null,
      durationMs: f.durationMs ?? null,
      replacementState: f.replacementState,
      isNew: f.newForCreator,
      uploadedAt: new Date(f.verifiedAt).toISOString(),
      fileName: materialFileName(m.roleName, m.spotNumber, f),
    };
  }

  async owned(creatorId: string, projectId: string): Promise<Project> {
    const project = await this.db.getRepository(Project).findOneBy({ id: projectId });
    if (!project || project.creatorId !== creatorId)
      throw new NotFoundException('Project not found');
    if (project.status === ProjectStatus.Cancelled) {
      throw new ConflictException({
        error: 'project_cancelled',
        message: 'Materials of a cancelled project are no longer available.',
      });
    }
    return project;
  }
}

function kindOf(mime: string): MediaKind {
  return mime.startsWith('audio/') ? 'voice' : 'photo';
}
