import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ActionTokenPurpose,
  CAST_LINK_TTL_SECONDS,
  EmailStatus,
  UPDATE_DELIVERY_BATCH_SIZE,
  UPDATE_DELIVERY_MAX_ATTEMPTS,
  UPDATE_MEDIA_LINK_TTL_DAYS,
  UpdateDeliveryStatus,
  UpdateStatus,
} from '@guestrole/shared';
import { DataSource } from 'typeorm';
import { ActionTokensService } from '../auth/action-tokens.service';
import { EmailService } from '../emails/email.service';
import { HeartbeatService } from '../ops/heartbeat.service';
import { castPath } from '../participant-access/cast-link.service';
import { StorageService } from '../storage/storage.service';
import { UpdateDelivery } from './entities/update-delivery.entity';
import { ProjectUpdate } from './entities/update.entity';

/** A claimed delivery stays ours this long; after it the row is due again (crashed worker). */
const LEASE_MS = 5 * 60_000;
/** Updates whose media never arrived are removed after a day. */
const ABANDONED_MEDIA_MS = 24 * 3600_000;

interface Claimed {
  id: string;
  updateId: string;
  participantId: string;
  attempts: number;
}

/** Backoff between attempts: 1, 2, 4, 8 … minutes, at most an hour. */
export function deliveryRetryDelayMs(attempts: number): number {
  return Math.min(60, 2 ** Math.max(0, attempts - 1)) * 60_000;
}

/**
 * Emails cast updates (GR-22): P05 to the whole cast, P06 to selected roles or
 * spots, key `update:{updateId}:{participantId}`. Claims up to 50 due
 * deliveries per run (SKIP LOCKED, so several instances share the work),
 * re-checks each recipient still has access, and retries failures with
 * backoff up to 5 times before an admin alert. Safe to run anywhere.
 */
@Injectable()
export class UpdateDeliveryJob {
  private readonly logger = new Logger(UpdateDeliveryJob.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly emails: EmailService,
    private readonly tokens: ActionTokensService,
    private readonly storage: StorageService,
    private readonly heartbeats: HeartbeatService,
  ) {}

  @Cron(CronExpression.EVERY_30_SECONDS, { name: 'update-deliveries' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.heartbeats.track('update-deliveries', async () => {
      // Keep going while full batches come back, within one run's budget.
      for (let i = 0; i < 10; i++) {
        if ((await this.runOnce()).claimed < UPDATE_DELIVERY_BATCH_SIZE) break;
      }
      await this.removeAbandoned();
    });
  }

  /** One batch. Tests call it directly. */
  async runOnce(
    opts: { updateIds?: string[]; now?: Date } = {},
  ): Promise<{ claimed: number; sent: number }> {
    const now = opts.now ?? new Date();
    const [claimed]: [Claimed[], number] = await this.db.query(
      `UPDATE "update_deliveries" d
          SET "next_attempt_at" = $2, "attempts" = d."attempts" + 1, "updated_at" = now()
        WHERE d."id" IN (
          SELECT "id" FROM "update_deliveries"
           WHERE "status" = 'pending' AND "next_attempt_at" <= $1
             AND ($4::uuid[] IS NULL OR "update_id" = ANY($4::uuid[]))
           ORDER BY "next_attempt_at"
           LIMIT $3
           FOR UPDATE SKIP LOCKED)
        RETURNING d."id", d."update_id" AS "updateId", d."participant_id" AS "participantId", d."attempts"`,
      [
        now.toISOString(),
        new Date(now.getTime() + LEASE_MS).toISOString(),
        UPDATE_DELIVERY_BATCH_SIZE,
        opts.updateIds ?? null,
      ],
    );
    let sent = 0;
    for (const d of claimed) {
      try {
        if (await this.deliver(d, now)) sent++;
      } catch (err) {
        await this.failed(d, (err as Error).message, now);
      }
    }
    await this.finishUpdates(claimed.map((d) => d.updateId));
    return { claimed: claimed.length, sent };
  }

  private async deliver(d: Claimed, now: Date): Promise<boolean> {
    const [ctx]: {
      email: string | null;
      eligible: boolean;
      body: string;
      audienceType: string;
      mediaKind: 'image' | 'clip' | null;
      projectTitle: string | null;
      creatorName: string;
    }[] = await this.db.query(
      `SELECT COALESCE(p."email", g."recipient_email") AS "email", u."body", u."audience"->>'type' AS "audienceType", u."media_kind" AS "mediaKind",
              pr."title" AS "projectTitle", c."display_name" AS "creatorName",
              (o."payment_status" = 'paid' AND o."needs_refund" = false AND pr."status" <> 'cancelled'
                 AND pr."deleted_at" IS NULL AND p."consent_id" IS NOT NULL
                 AND (o."is_gift" = false OR g."claim_status" = 'claimed')) AS "eligible"
         FROM "update_deliveries" d
         JOIN "updates" u ON u."id" = d."update_id"
         JOIN "projects" pr ON pr."id" = u."project_id"
         JOIN "creators" c ON c."id" = pr."creator_id"
         JOIN "participants" p ON p."id" = d."participant_id"
         LEFT JOIN "orders" o ON o."id" = p."order_id"
         LEFT JOIN "gifts" g ON g."order_id" = o."id"
        WHERE d."id" = $1`,
      [d.id],
    );
    // Refunded, cancelled or otherwise no longer in the cast since the update was sent.
    if (!ctx?.eligible || !ctx.email) {
      await this.db.getRepository(UpdateDelivery).update(d.id, {
        status: UpdateDeliveryStatus.Skipped,
        lastError: ctx?.email ? 'no_longer_in_cast' : 'no_email',
      });
      return false;
    }

    const { token: castToken } = await this.tokens.issue(
      ActionTokenPurpose.ParticipantAccess,
      d.participantId,
      CAST_LINK_TTL_SECONDS,
    );
    const mediaUrl = ctx.mediaKind
      ? this.emails.webUrl(
          `/u/${encodeURIComponent(
            (
              await this.tokens.issue(
                ActionTokenPurpose.UpdateMedia,
                d.id,
                UPDATE_MEDIA_LINK_TTL_DAYS * 24 * 3600,
              )
            ).token,
          )}`,
        )
      : null;
    const data = {
      creator: ctx.creatorName,
      project: ctx.projectTitle ?? 'the project',
      message: ctx.body,
      mediaUrl,
      mediaKind: ctx.mediaKind,
      castUrl: this.emails.webUrl(castPath(castToken)),
      brand: { creatorName: ctx.creatorName },
    };
    const idempotencyKey = `update:${d.updateId}:${d.participantId}`;
    const event =
      ctx.audienceType === 'all'
        ? await this.emails.send({
            template: 'P05',
            to: ctx.email,
            idempotencyKey,
            data,
            retryFailed: true,
            mysteryCheck: { participantId: d.participantId, creatorText: [ctx.body] },
          })
        : await this.emails.send({
            template: 'P06',
            to: ctx.email,
            idempotencyKey,
            data,
            retryFailed: true,
            mysteryCheck: { participantId: d.participantId, creatorText: [ctx.body] },
          });

    if (event.status === EmailStatus.Suppressed) {
      // The update named a mystery recipient's role (GR-31): never sent, and kept off their cast page too.
      await this.db.getRepository(UpdateDelivery).update(d.id, {
        status: UpdateDeliveryStatus.Skipped,
        emailEventId: event.id,
        lastError: 'mystery_leak',
      });
      return false;
    }
    if (event.status === EmailStatus.Failed || event.status === EmailStatus.Queued) {
      // Queued: another worker is sending this key right now; look again later.
      await this.failed(
        d,
        event.status === EmailStatus.Queued ? 'in_flight' : (event.lastError ?? 'send_failed'),
        now,
        event.id,
      );
      return false;
    }
    await this.db.getRepository(UpdateDelivery).update(d.id, {
      status: UpdateDeliveryStatus.Sent,
      emailEventId: event.id,
      sentAt: new Date(),
      lastError: null,
    });
    return true;
  }

  private async failed(d: Claimed, error: string, now: Date, emailEventId?: string) {
    const final = d.attempts >= UPDATE_DELIVERY_MAX_ATTEMPTS;
    await this.db.getRepository(UpdateDelivery).update(d.id, {
      status: final ? UpdateDeliveryStatus.Failed : UpdateDeliveryStatus.Pending,
      nextAttemptAt: new Date(now.getTime() + deliveryRetryDelayMs(d.attempts)),
      lastError: error.slice(0, 500),
      ...(emailEventId ? { emailEventId } : {}),
    });
    if (final) {
      // Admin alert (no Sentry yet: this log line is the alert). IDs only.
      this.logger.error(
        `ALERT update delivery ${d.id} for update ${d.updateId} failed after ${d.attempts} attempts`,
      );
    }
  }

  /** An update is sent once none of its deliveries is pending. */
  private async finishUpdates(updateIds: string[]) {
    if (!updateIds.length) return;
    await this.db.query(
      `UPDATE "updates" u SET "status" = 'sent', "updated_at" = now()
        WHERE u."id" = ANY($1::uuid[]) AND u."status" = 'sending'
          AND NOT EXISTS (SELECT 1 FROM "update_deliveries" d WHERE d."update_id" = u."id" AND d."status" = 'pending')`,
      [[...new Set(updateIds)]],
    );
  }

  /** Updates created with media that never arrived: delete the object (if any) and the row. */
  async removeAbandoned(now = new Date()): Promise<number> {
    const rows = await this.db
      .getRepository(ProjectUpdate)
      .createQueryBuilder('u')
      .addSelect('u.mediaKey')
      .where('u.status = :status AND u.createdAt < :before', {
        status: UpdateStatus.AwaitingMedia,
        before: new Date(now.getTime() - ABANDONED_MEDIA_MS),
      })
      .limit(100)
      .getMany();
    for (const row of rows) {
      if (row.mediaKey) await this.storage.delete('private', row.mediaKey);
      await this.db
        .getRepository(ProjectUpdate)
        .delete({ id: row.id, status: UpdateStatus.AwaitingMedia });
    }
    return rows.length;
  }
}
