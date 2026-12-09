import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { ABANDONED_UPLOAD_RETENTION_DAYS, MaterialAccessState } from '@guestrole/shared';
import { DataSource } from 'typeorm';
import { removeExpiredRateLimits } from '../../common/rate-limit/postgres-throttler.storage';
import { HeartbeatService } from '../ops/heartbeat.service';
import { StorageService } from '../storage/storage.service';

const BATCH = 200;
const DAY_MS = 24 * 3600_000;

interface FileRow {
  id: string;
  objectKey: string;
  previewKey: string | null;
}

/**
 * Hourly cleanup (GR-34).
 *
 * - Abandoned uploads (Q13 default, ABANDONED_UPLOAD_RETENTION_DAYS = 7): a fan who uploaded but never paid, with
 *   no activity for 7 days, has every file deleted from storage and their name and email cleared. A fan with an
 *   order in progress, paid, refunded or disputed is never touched. Creators never saw these files (GR-12).
 * - Upload slots never confirmed (URL issued, file never verified) older than 7 days, for anyone.
 * - Rate-limit counters that ended over an hour ago.
 *
 * Material rows are soft-deleted (`deleted_at`, `access_state = deleted`) so the record of what was removed
 * stays; the object keys go with the files.
 */
@Injectable()
export class CleanupJob {
  private readonly logger = new Logger(CleanupJob.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly storage: StorageService,
    private readonly heartbeats: HeartbeatService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'cleanup' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.heartbeats.track('cleanup', () => this.run());
  }

  async run(now = new Date()) {
    const abandoned = await this.removeAbandonedUploads(now);
    const unconfirmed = await this.removeUnconfirmedUploads(now);
    const rateLimits = await removeExpiredRateLimits(this.db);
    if (abandoned.participants || unconfirmed) {
      this.logger.log(
        `Cleanup: ${abandoned.participants} abandoned drafts (${abandoned.files} files), ${unconfirmed} unconfirmed uploads`,
      );
    }
    return { ...abandoned, unconfirmed, rateLimits };
  }

  /** Unpaid drafts idle for the retention period: files deleted, name and email cleared. */
  async removeAbandonedUploads(now = new Date()): Promise<{ participants: number; files: number }> {
    const before = new Date(now.getTime() - ABANDONED_UPLOAD_RETENTION_DAYS * DAY_MS);
    const drafts: { id: string }[] = await this.db.query(
      `SELECT p."id" FROM "participants" p
        WHERE p."updated_at" < $1
          AND (p."name" IS NOT NULL OR p."email" IS NOT NULL
               OR EXISTS (SELECT 1 FROM "materials" m WHERE m."participant_id" = p."id" AND m."deleted_at" IS NULL))
          -- Never a fan with an order in progress or one that took money.
          AND NOT EXISTS (SELECT 1 FROM "orders" o
                           WHERE (o."participant_id" = p."id" OR o."id" = p."order_id")
                             AND o."payment_status" IN ('pending', 'paid', 'refunded', 'disputed'))
          -- Still uploading recently counts as activity.
          AND NOT EXISTS (SELECT 1 FROM "materials" m
                           WHERE m."participant_id" = p."id" AND m."created_at" >= $1)
        ORDER BY p."updated_at" LIMIT ${BATCH}`,
      [before],
    );
    let files = 0;
    for (const { id } of drafts) {
      const rows: FileRow[] = await this.db.query(
        `SELECT "id", "object_key" AS "objectKey", "preview_key" AS "previewKey"
           FROM "materials" WHERE "participant_id" = $1 AND "deleted_at" IS NULL`,
        [id],
      );
      files += await this.deleteFiles(rows, now);
      // Clear personal data only once every file is gone; a failed delete is retried next run.
      const [{ left }]: { left: number }[] = await this.db.query(
        `SELECT count(*)::int AS "left" FROM "materials" WHERE "participant_id" = $1 AND "deleted_at" IS NULL`,
        [id],
      );
      if (left === 0) {
        await this.db.query(
          `UPDATE "participants" SET "name" = NULL, "email" = NULL, "updated_at" = $2 WHERE "id" = $1`,
          [id, now],
        );
      }
    }
    return { participants: drafts.length, files };
  }

  /** Upload URLs issued but never confirmed, past the retention period. */
  async removeUnconfirmedUploads(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - ABANDONED_UPLOAD_RETENTION_DAYS * DAY_MS);
    const rows: FileRow[] = await this.db.query(
      `SELECT "id", "object_key" AS "objectKey", "preview_key" AS "previewKey" FROM "materials"
        WHERE "verified_at" IS NULL AND "deleted_at" IS NULL AND "created_at" < $1
        ORDER BY "created_at" LIMIT ${BATCH}`,
      [before],
    );
    return this.deleteFiles(rows, now);
  }

  private async deleteFiles(rows: FileRow[], now: Date): Promise<number> {
    let deleted = 0;
    for (const row of rows) {
      try {
        await this.storage.delete('private', row.objectKey);
        if (row.previewKey) await this.storage.delete('private', row.previewKey);
      } catch (err) {
        // IDs only in logs.
        this.logger.warn(`Material ${row.id} not deleted yet: ${(err as Error).name}`);
        continue;
      }
      await this.db.query(
        `UPDATE "materials" SET "access_state" = $2, "deleted_at" = $3, "updated_at" = $3 WHERE "id" = $1`,
        [row.id, MaterialAccessState.Deleted, now],
      );
      deleted++;
    }
    return deleted;
  }
}
