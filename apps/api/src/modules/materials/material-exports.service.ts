import { PassThrough, type Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { EXPORT_RETENTION_SECONDS, EXPORT_URL_TTL_SECONDS, ExportStatus } from '@guestrole/shared';
import { DataSource, In, IsNull, LessThan } from 'typeorm';
import { ZipFile } from 'yazl';
import { HeartbeatService } from '../ops/heartbeat.service';
import { Project } from '../projects/entities/project.entity';
import { Role } from '../roles/entities/role.entity';
import { StorageService } from '../storage/storage.service';
import { castMaterials, castMembers, fileSlug, materialFileName } from './cast-materials';
import { CreatorMaterialsService } from './creator-materials.service';
import { MaterialExport } from './entities/material-export.entity';

/** A building export older than this is assumed dead (crashed worker) and built again. */
const STALE_BUILD_MS = 15 * 60_000;
const MAX_ATTEMPTS = 3;

export interface ExportView {
  id: string;
  projectId: string;
  roleId: string | null;
  status: ExportStatus;
  fileCount: number | null;
  sizeBytes: number | null;
  createdAt: string;
  readyAt: string | null;
  /** When the file is deleted. */
  expiresAt: string | null;
  /** 15-minute signed link, only while ready. Ask again for a fresh one. */
  download: { url: string; expiresAt: string; fileName: string } | null;
}

/**
 * ZIP downloads of cast materials (GR-20). A request records an export; the
 * export job streams the current files from the private bucket into a ZIP and
 * uploads it back under `exports/` (multipart, so memory stays flat whatever
 * the size). Exports are claimed with SKIP LOCKED, so one build per export.
 * Files are deleted after 24 hours.
 */
@Injectable()
export class MaterialExportsService {
  private readonly logger = new Logger(MaterialExportsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly storage: StorageService,
    private readonly materials: CreatorMaterialsService,
    private readonly heartbeats: HeartbeatService,
  ) {}

  /** Starts a ZIP of the project, or of one role. An export of the same scope still being built is reused. */
  async request(creatorId: string, projectId: string, roleId: string | null): Promise<ExportView> {
    await this.materials.owned(creatorId, projectId);
    if (roleId && !(await this.db.getRepository(Role).existsBy({ id: roleId, projectId }))) {
      throw new NotFoundException('Role not found');
    }
    const members = await castMembers(this.db.manager, creatorId, projectId, roleId ?? undefined);
    const files = await castMaterials(
      this.db.manager,
      members.map((m) => m.participantId),
    );
    if (!files.length) {
      throw new ConflictException({
        error: 'nothing_to_export',
        message: 'No cast materials to download yet.',
      });
    }
    const repo = this.db.getRepository(MaterialExport);
    const reuse = await repo.findOne({
      where: {
        projectId,
        roleId: roleId ?? IsNull(),
        status: In([ExportStatus.Pending, ExportStatus.Building]),
      },
      order: { createdAt: 'DESC' },
    });
    const row = reuse ?? (await repo.save({ projectId, roleId, requestedBy: creatorId }));
    if (!reuse && process.env.JOBS_ENABLED !== 'false') {
      // Start now rather than at the next tick; the job picks it up anyway if this instance dies.
      setImmediate(
        () =>
          void this.buildNext().catch((err: Error) =>
            this.logger.error(`Export kick failed: ${err.message}`),
          ),
      );
    }
    return this.view(row, null);
  }

  async get(creatorId: string, projectId: string, exportId: string): Promise<ExportView> {
    const project = await this.db.getRepository(Project).findOneBy({ id: projectId });
    if (!project || project.creatorId !== creatorId)
      throw new NotFoundException('Export not found');
    const row = await this.db
      .getRepository(MaterialExport)
      .createQueryBuilder('e')
      .addSelect('e.objectKey')
      .where('e.id = :exportId AND e.projectId = :projectId', { exportId, projectId })
      .getOne();
    if (!row) throw new NotFoundException('Export not found');
    return this.view(row, project);
  }

  @Cron(CronExpression.EVERY_10_SECONDS, { name: 'material-exports' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.heartbeats.track('material-exports', async () => {
      while (await this.buildNext()) {
        // One at a time per instance; other instances take the next ones.
      }
      await this.deleteExpired();
    });
  }

  /** Builds the oldest pending export (or a dead build). Returns false when there was none. */
  async buildNext(now = new Date()): Promise<boolean> {
    const [rows]: [{ id: string }[], number] = await this.db.query(
      `UPDATE "exports" SET "status" = 'building', "started_at" = $1, "attempts" = "attempts" + 1, "updated_at" = now()
        WHERE "id" = (
          SELECT "id" FROM "exports"
           WHERE "status" = 'pending' OR ("status" = 'building' AND "started_at" < $2)
           ORDER BY "created_at" LIMIT 1
           FOR UPDATE SKIP LOCKED)
        RETURNING "id"`,
      [now.toISOString(), new Date(now.getTime() - STALE_BUILD_MS).toISOString()],
    );
    if (!rows.length) return false;
    const row = await this.db.getRepository(MaterialExport).findOneByOrFail({ id: rows[0].id });
    try {
      await this.build(row);
    } catch (err) {
      const failed = row.attempts >= MAX_ATTEMPTS;
      this.logger.error(
        `${failed ? 'ALERT ' : ''}export ${row.id} attempt ${row.attempts} failed: ${(err as Error).message}`,
      );
      await this.db.getRepository(MaterialExport).update(row.id, {
        status: failed ? ExportStatus.Failed : ExportStatus.Pending,
        lastError: (err as Error).message.slice(0, 500),
      });
    }
    return true;
  }

  private async build(row: MaterialExport): Promise<void> {
    const project = await this.db.getRepository(Project).findOneByOrFail({ id: row.projectId });
    // The same visibility rules as the screen, checked again at build time (a refund or cancel may have happened).
    const members = await castMembers(
      this.db.manager,
      project.creatorId,
      row.projectId,
      row.roleId ?? undefined,
    );
    const files = await castMaterials(
      this.db.manager,
      members.map((m) => m.participantId),
    );
    const memberOf = new Map(members.map((m) => [m.participantId, m]));
    const roleFolders = folderNames(members);

    const zip = new ZipFile();
    const seen = new Set<string>();
    let count = 0;
    for (const f of files) {
      const m = memberOf.get(f.participantId)!;
      const slotKey = `${f.participantId}:${f.slot}`;
      if (seen.has(slotKey)) continue; // current version only
      seen.add(slotKey);
      const name = materialFileName(m.roleName, m.spotNumber, f);
      const path = row.roleId ? name : `${roleFolders.get(m.roleId)}/${name}`;
      // Photos are already compressed; storing them is faster and the ZIP is no bigger.
      zip.addReadStreamLazy(path, { compress: false, mtime: new Date(f.verifiedAt) }, (cb) => {
        this.storage.stream('private', f.objectKey).then(
          (s) => cb(null, s),
          (err) => cb(err, undefined as never),
        );
      });
      count++;
    }
    zip.end();

    const objectKey = `exports/${randomUUID()}/${randomUUID()}.zip`;
    const body = new PassThrough();
    zip.outputStream.on('error', (err) => body.destroy(err));
    zip.outputStream.pipe(body);
    const sizeBytes = await this.storage.putStream(
      'private',
      objectKey,
      body as Readable,
      'application/zip',
    );

    const readyAt = new Date();
    await this.db.getRepository(MaterialExport).update(row.id, {
      status: ExportStatus.Ready,
      objectKey,
      sizeBytes,
      fileCount: count,
      readyAt,
      expiresAt: new Date(readyAt.getTime() + EXPORT_RETENTION_SECONDS * 1000),
      lastError: null,
    });
  }

  /** Deletes ZIPs past their 24 hours. */
  async deleteExpired(now = new Date()): Promise<number> {
    const repo = this.db.getRepository(MaterialExport);
    const due = await repo
      .createQueryBuilder('e')
      .addSelect('e.objectKey')
      .where({ status: ExportStatus.Ready, expiresAt: LessThan(now) })
      .limit(100)
      .getMany();
    for (const e of due) {
      try {
        if (e.objectKey) await this.storage.delete('private', e.objectKey);
        await repo.update(e.id, { status: ExportStatus.Expired, objectKey: null });
      } catch (err) {
        this.logger.warn(`Export ${e.id} not deleted yet: ${(err as Error).message}`);
      }
    }
    return due.length;
  }

  private async view(row: MaterialExport, project: Project | null): Promise<ExportView> {
    const ready =
      row.status === ExportStatus.Ready &&
      row.objectKey &&
      row.expiresAt &&
      row.expiresAt > new Date();
    let download: ExportView['download'] = null;
    if (ready && project) {
      const role = row.roleId
        ? await this.db
            .getRepository(Role)
            .findOne({ where: { id: row.roleId }, withDeleted: true })
        : null;
      const fileName = `${fileSlug(project.title ?? 'project')}${role ? `-${fileSlug(role.name)}` : ''}-materials.zip`;
      download = {
        url: await this.storage.signDownload(
          'private',
          row.objectKey!,
          EXPORT_URL_TTL_SECONDS,
          fileName,
        ),
        expiresAt: new Date(Date.now() + EXPORT_URL_TTL_SECONDS * 1000).toISOString(),
        fileName,
      };
    }
    return {
      id: row.id,
      projectId: row.projectId,
      roleId: row.roleId,
      status: ready || row.status !== ExportStatus.Ready ? row.status : ExportStatus.Expired,
      fileCount: row.fileCount,
      sizeBytes: row.sizeBytes,
      createdAt: row.createdAt.toISOString(),
      readyAt: row.readyAt?.toISOString() ?? null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      download,
    };
  }
}

/** One folder per role in a project ZIP; two roles with the same name get distinct folders. */
function folderNames(members: { roleId: string; roleName: string }[]): Map<string, string> {
  const folders = new Map<string, string>();
  const used = new Set<string>();
  for (const m of members) {
    if (folders.has(m.roleId)) continue;
    const base = fileSlug(m.roleName);
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base}-${i}`;
    used.add(name);
    folders.set(m.roleId, name);
  }
  return folders;
}
