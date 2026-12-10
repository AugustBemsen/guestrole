import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  DOWNLOAD_URL_TTL_SECONDS,
  ProjectStatus,
  UPDATE_MEDIA_RULES,
  UPLOAD_URL_TTL_SECONDS,
  UpdateDeliveryStatus,
  type UpdateMediaKind,
  UpdateStatus,
} from '@guestrole/shared';
import { fileTypeFromBuffer } from 'file-type';
import { DataSource, type EntityManager } from 'typeorm';
import { castMembers, type CastMemberRow } from '../materials/cast-materials';
import { Project } from '../projects/entities/project.entity';
import { type SignedUpload, StorageService } from '../storage/storage.service';
import { UpdateDelivery } from './entities/update-delivery.entity';
import { ProjectUpdate, type UpdateAudience } from './entities/update.entity';

/** Bytes file-type needs to recognise jpg, png, webp and mp4. */
const SNIFF_BYTES = 4100;

/** Updates can go out while casting is open and during production. */
const UPDATES_OPEN: readonly ProjectStatus[] = [
  ProjectStatus.CastingOpen,
  ProjectStatus.InProduction,
];

export interface CreateUpdateInput {
  idempotencyKey: string;
  body: string;
  audience: UpdateAudience;
  mysteryConfirmed?: boolean;
  media?: { mime: string; sizeBytes: number } | null;
}

export interface UpdateView {
  id: string;
  status: UpdateStatus;
  body: string;
  audience: UpdateAudience;
  /** For example `All cast` or `Villain #1, #3 · Getaway Driver`. Never names or emails. */
  audienceLabel: string;
  media: { kind: UpdateMediaKind; mime: string } | null;
  mysteryConfirmed: boolean;
  sentAt: string | null;
  recipientCount: number;
  deliveries: { pending: number; sent: number; failed: number; skipped: number };
  createdAt: string;
}

export interface UpdateAudienceOptions {
  /** Paid cast members who would get an "All cast" update. */
  total: number;
  /** Tick "this doesn't reveal the role" before sending to an audience with gift recipients. */
  hasGiftRecipients: boolean;
  roles: {
    roleId: string;
    name: string;
    spots: { spotNumber: number; label: string; isGift: boolean }[];
  }[];
}

/**
 * Private cast updates (GR-22, C12). The creator picks all cast or roles and
 * spots (never people), writes a message and may attach one image or clip.
 * Recipients are the visible cast of `castMembers` (paid, not refunding,
 * consented, gift claimed), fixed when sending starts; `UpdateDeliveryJob`
 * then emails each one P05 or P06.
 */
@Injectable()
export class UpdatesService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly storage: StorageService,
  ) {}

  /** C12 audience picker: roles and spot numbers with a paid cast member. */
  async audienceOptions(creatorId: string, projectId: string): Promise<UpdateAudienceOptions> {
    await this.owned(this.db.manager, creatorId, projectId);
    const members = await castMembers(this.db.manager, creatorId, projectId);
    const roles = new Map<string, UpdateAudienceOptions['roles'][number]>();
    for (const m of members) {
      const role = roles.get(m.roleId) ?? { roleId: m.roleId, name: m.roleName, spots: [] };
      role.spots.push({
        spotNumber: m.spotNumber,
        label: `${m.roleName} #${m.spotNumber}`,
        isGift: m.isGift,
      });
      roles.set(m.roleId, role);
    }
    return {
      total: members.length,
      hasGiftRecipients: members.some((m) => m.isGift),
      roles: [...roles.values()],
    };
  }

  /**
   * Creates an update. Text only: sending starts now. With media: answers a
   * signed upload; sending starts at `confirmMedia`. The same idempotency key
   * returns the update already created (a double click sends once).
   */
  async create(
    creatorId: string,
    projectId: string,
    input: CreateUpdateInput,
  ): Promise<{ update: UpdateView; upload: SignedUpload | null }> {
    const existing = await this.db
      .getRepository(ProjectUpdate)
      .createQueryBuilder('u')
      .addSelect('u.mediaKey')
      .where('u.projectId = :projectId AND u.idempotencyKey = :key', {
        projectId,
        key: input.idempotencyKey,
      })
      .getOne();
    if (existing) {
      await this.owned(this.db.manager, creatorId, projectId);
      return { update: await this.view(existing), upload: await this.reSign(existing) };
    }

    const media = input.media ? checkMedia(input.media.mime, input.media.sizeBytes) : null;
    const result = await this.db.transaction(async (em) => {
      await this.owned(em, creatorId, projectId, true);
      const recipients = await this.recipients(em, creatorId, projectId, input.audience);
      assertMysteryConfirmed(recipients, input.mysteryConfirmed ?? false);

      const inserted = await em
        .createQueryBuilder()
        .insert()
        .into(ProjectUpdate)
        .values({
          projectId,
          idempotencyKey: input.idempotencyKey,
          body: input.body,
          audience: normaliseAudience(input.audience),
          mysteryConfirmed: input.mysteryConfirmed ?? false,
          status: media ? UpdateStatus.AwaitingMedia : UpdateStatus.Sending,
          mediaKey: media ? this.storage.newKey('private') : null,
          mediaKind: media?.kind ?? null,
          mediaMime: media?.mime ?? null,
          mediaSizeBytes: media ? String(input.media!.sizeBytes) : null,
        })
        .orIgnore() // a concurrent click with the same key
        .returning('id')
        .execute();
      const id = (inserted.raw as { id: string }[])[0]?.id;
      if (!id) return null;
      if (!media) await startSending(em, id, recipients);
      return id;
    });

    const update = await this.db
      .getRepository(ProjectUpdate)
      .createQueryBuilder('u')
      .addSelect('u.mediaKey')
      .where(result ? 'u.id = :id' : 'u.projectId = :projectId AND u.idempotencyKey = :key', {
        id: result,
        projectId,
        key: input.idempotencyKey,
      })
      .getOneOrFail();
    return { update: await this.view(update), upload: await this.reSign(update) };
  }

  /** A fresh upload URL while the media is still awaited (also when the same click is replayed). */
  private async reSign(row: ProjectUpdate): Promise<SignedUpload | null> {
    if (row.status !== UpdateStatus.AwaitingMedia || !row.mediaKey) return null;
    return this.storage.signUpload(
      'private',
      row.mediaKey,
      row.mediaMime!,
      Number(row.mediaSizeBytes),
      UPLOAD_URL_TTL_SECONDS,
    );
  }

  /**
   * The media is uploaded: check it is what was declared (sniffed type, size), then start sending. A wrong file
   * is deleted and answers 422 `file_type_mismatch`; the creator starts over with a new idempotency key.
   */
  async confirmMedia(
    creatorId: string,
    projectId: string,
    updateId: string,
    mysteryConfirmed?: boolean,
  ): Promise<UpdateView> {
    const row = await this.db
      .getRepository(ProjectUpdate)
      .createQueryBuilder('u')
      .addSelect('u.mediaKey')
      .where('u.id = :updateId AND u.projectId = :projectId', { updateId, projectId })
      .getOne();
    if (!row) throw new NotFoundException('Update not found');
    await this.owned(this.db.manager, creatorId, projectId);
    if (row.status !== UpdateStatus.AwaitingMedia) return this.view(row);

    const head = await this.storage.head('private', row.mediaKey!);
    if (!head) throw new UnprocessableEntityException({ error: 'not_uploaded' });
    const sniffed = await fileTypeFromBuffer(
      await this.storage.read('private', row.mediaKey!, SNIFF_BYTES),
    );
    const rule = UPDATE_MEDIA_RULES[row.mediaKind!];
    if (
      !sniffed ||
      !(rule.mimes as readonly string[]).includes(sniffed.mime) ||
      head.sizeBytes > rule.maxBytes ||
      head.sizeBytes !== Number(row.mediaSizeBytes)
    ) {
      await this.storage.delete('private', row.mediaKey!);
      await this.db
        .getRepository(ProjectUpdate)
        .delete({ id: row.id, status: UpdateStatus.AwaitingMedia });
      throw new UnprocessableEntityException({ error: 'file_type_mismatch' });
    }

    await this.db.transaction(async (em) => {
      const locked = await em
        .getRepository(ProjectUpdate)
        .createQueryBuilder('u')
        .setLock('pessimistic_write')
        .where('u.id = :id', { id: row.id })
        .getOne();
      if (!locked || locked.status !== UpdateStatus.AwaitingMedia) return;
      await this.owned(em, creatorId, projectId, true);
      const recipients = await this.recipients(em, creatorId, projectId, locked.audience);
      const confirmed = locked.mysteryConfirmed || mysteryConfirmed === true;
      // A gift may have been claimed since the update was created.
      assertMysteryConfirmed(recipients, confirmed);
      if (confirmed !== locked.mysteryConfirmed) {
        await em.update(ProjectUpdate, locked.id, { mysteryConfirmed: true });
      }
      await startSending(em, locked.id, recipients);
    });
    return this.view(await this.db.getRepository(ProjectUpdate).findOneByOrFail({ id: row.id }));
  }

  /** Sent updates, newest first, with recipient count and delivery summary. */
  async list(creatorId: string, projectId: string): Promise<UpdateView[]> {
    await this.owned(this.db.manager, creatorId, projectId);
    const rows = await this.db.getRepository(ProjectUpdate).find({
      where: [
        { projectId, status: UpdateStatus.Sending },
        { projectId, status: UpdateStatus.Sent },
      ],
      order: { sentAt: 'DESC', createdAt: 'DESC' },
    });
    return this.views(rows);
  }

  async get(creatorId: string, projectId: string, updateId: string): Promise<UpdateView> {
    await this.owned(this.db.manager, creatorId, projectId);
    const row = await this.db.getRepository(ProjectUpdate).findOneBy({ id: updateId, projectId });
    if (!row) throw new NotFoundException('Update not found');
    return this.view(row);
  }

  /** The creator previews the media of their own update: a 5-minute inline link. */
  async mediaUrl(creatorId: string, projectId: string, updateId: string) {
    await this.owned(this.db.manager, creatorId, projectId);
    return this.signedMedia(updateId, { projectId });
  }

  /** A short-lived inline link to an update's media, or 404 when it has none. */
  async signedMedia(updateId: string, where: { projectId?: string } = {}) {
    const row = await this.db
      .getRepository(ProjectUpdate)
      .createQueryBuilder('u')
      .addSelect('u.mediaKey')
      .where('u.id = :updateId', { updateId })
      .andWhere(where.projectId ? 'u.projectId = :projectId' : 'TRUE', {
        projectId: where.projectId,
      })
      .getOne();
    if (!row?.mediaKey || row.status === UpdateStatus.AwaitingMedia)
      throw new NotFoundException('No media');
    return {
      kind: row.mediaKind!,
      mime: row.mediaMime!,
      url: await this.storage.signView('private', row.mediaKey, DOWNLOAD_URL_TTL_SECONDS),
      expiresAt: new Date(Date.now() + DOWNLOAD_URL_TTL_SECONDS * 1000).toISOString(),
    };
  }

  /** The cast members an audience reaches right now. 422 for roles or spots without paid cast, or nobody. */
  private async recipients(
    em: EntityManager,
    creatorId: string,
    projectId: string,
    audience: UpdateAudience,
  ): Promise<CastMemberRow[]> {
    const members = await castMembers(em, creatorId, projectId);
    let chosen = members;
    if (audience.type === 'selected') {
      chosen = [];
      for (const pick of audience.roles) {
        const ofRole = members.filter((m) => m.roleId === pick.roleId);
        if (!ofRole.length)
          throw new UnprocessableEntityException({ error: 'unknown_role', roleId: pick.roleId });
        if (!pick.spots?.length) {
          chosen.push(...ofRole);
          continue;
        }
        for (const spot of new Set(pick.spots)) {
          const member = ofRole.find((m) => m.spotNumber === spot);
          if (!member) {
            throw new UnprocessableEntityException({
              error: 'unknown_spot',
              roleId: pick.roleId,
              spotNumber: spot,
            });
          }
          chosen.push(member);
        }
      }
    }
    const unique = [...new Map(chosen.map((m) => [m.participantId, m])).values()];
    if (!unique.length) throw new UnprocessableEntityException({ error: 'no_recipients' });
    return unique;
  }

  private async owned(em: EntityManager, creatorId: string, projectId: string, forSending = false) {
    const project = await em.getRepository(Project).findOneBy({ id: projectId });
    if (!project || project.creatorId !== creatorId)
      throw new NotFoundException('Project not found');
    if (forSending && !UPDATES_OPEN.includes(project.status)) {
      throw new ConflictException({
        error: 'updates_locked',
        message: 'Updates can be sent while casting is open or in production.',
      });
    }
    return project;
  }

  private async view(row: ProjectUpdate): Promise<UpdateView> {
    return (await this.views([row]))[0];
  }

  private async views(rows: ProjectUpdate[]): Promise<UpdateView[]> {
    if (!rows.length) return [];
    const counts: { updateId: string; status: UpdateDeliveryStatus; n: number }[] =
      await this.db.query(
        `SELECT "update_id" AS "updateId", "status", count(*)::int AS "n"
         FROM "update_deliveries" WHERE "update_id" = ANY($1::uuid[]) GROUP BY 1, 2`,
        [rows.map((r) => r.id)],
      );
    const roleNames = new Map<string, string>(
      (
        (await this.db.query(
          `SELECT "id", "name" FROM "roles" WHERE "project_id" = ANY($1::uuid[])`,
          [[...new Set(rows.map((r) => r.projectId))]],
        )) as { id: string; name: string }[]
      ).map((r) => [r.id, r.name]),
    );
    return rows.map((r) => {
      const deliveries = { pending: 0, sent: 0, failed: 0, skipped: 0 };
      for (const c of counts.filter((c) => c.updateId === r.id)) deliveries[c.status] = c.n;
      return {
        id: r.id,
        status: r.status,
        body: r.body,
        audience: r.audience,
        audienceLabel: audienceLabel(r.audience, roleNames),
        media: r.mediaKind ? { kind: r.mediaKind, mime: r.mediaMime! } : null,
        mysteryConfirmed: r.mysteryConfirmed,
        sentAt: r.sentAt?.toISOString() ?? null,
        recipientCount: r.recipientCount,
        deliveries,
        createdAt: r.createdAt.toISOString(),
      };
    });
  }
}

/** Fixes the recipients (one pending delivery each) and marks the update sending. */
async function startSending(em: EntityManager, updateId: string, recipients: CastMemberRow[]) {
  await em
    .createQueryBuilder()
    .insert()
    .into(UpdateDelivery)
    .values(recipients.map((m) => ({ updateId, participantId: m.participantId })))
    .orIgnore()
    .execute();
  await em.update(ProjectUpdate, updateId, {
    status: UpdateStatus.Sending,
    sentAt: new Date(),
    recipientCount: recipients.length,
  });
}

function checkMedia(mime: string, sizeBytes: number): { kind: UpdateMediaKind; mime: string } {
  for (const kind of Object.keys(UPDATE_MEDIA_RULES) as UpdateMediaKind[]) {
    const rule = UPDATE_MEDIA_RULES[kind];
    if (!(rule.mimes as readonly string[]).includes(mime)) continue;
    if (sizeBytes > rule.maxBytes) {
      throw new UnprocessableEntityException({ error: 'media_too_large', maxBytes: rule.maxBytes });
    }
    return { kind, mime };
  }
  throw new UnprocessableEntityException({ error: 'unsupported_media' });
}

function assertMysteryConfirmed(recipients: CastMemberRow[], confirmed: boolean) {
  if (!confirmed && recipients.some((m) => m.isGift)) {
    throw new UnprocessableEntityException({
      error: 'mystery_confirmation_required',
      message:
        'Some recipients are mystery gift recipients: confirm the update does not reveal their role.',
    });
  }
}

function normaliseAudience(audience: UpdateAudience): UpdateAudience {
  if (audience.type === 'all') return { type: 'all' };
  return {
    type: 'selected',
    roles: audience.roles.map((r) => ({
      roleId: r.roleId,
      spots: r.spots?.length ? [...new Set(r.spots)].sort((a, b) => a - b) : null,
    })),
  };
}

function audienceLabel(audience: UpdateAudience, roleNames: Map<string, string>): string {
  if (audience.type === 'all') return 'All cast';
  return audience.roles
    .map((r) => {
      const name = roleNames.get(r.roleId) ?? 'Role';
      return r.spots?.length ? `${name} ${r.spots.map((s) => `#${s}`).join(', ')}` : name;
    })
    .join(' · ');
}
