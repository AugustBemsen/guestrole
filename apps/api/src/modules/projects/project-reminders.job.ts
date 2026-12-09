import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { CASTING_CLOSING_NOTICE_HOURS, PRODUCTION_REMINDER_DAYS } from '@guestrole/shared';
import { DataSource } from 'typeorm';
import { EmailService } from '../emails/email.service';
import { HeartbeatService } from '../ops/heartbeat.service';
import { PublicImagesService } from '../storage/public-images.service';

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

interface Due {
  id: string;
  title: string | null;
  artworkKey: string | null;
  email: string;
}

/**
 * Creator reminders (GR-27), hourly:
 * - C-E08 "casting closes soon" once, CASTING_CLOSING_NOTICE_HOURS before `closes_at` (again only if the
 *   creator extends casting, since the key carries the closing time);
 * - C-E09 every PRODUCTION_REMINDER_DAYS in production without a Cast Update (default for the reference's
 *   "due for an update or release"). A sent update restarts the count.
 */
@Injectable()
export class ProjectRemindersJob {
  private readonly logger = new Logger(ProjectRemindersJob.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly emails: EmailService,
    private readonly images: PublicImagesService,
    private readonly heartbeats: HeartbeatService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'project-reminders' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.heartbeats.track('project-reminders', async () => {
      await this.run();
    });
  }

  async run(now = new Date()): Promise<{ closing: number; production: number }> {
    return { closing: await this.closingSoon(now), production: await this.inProduction(now) };
  }

  private async closingSoon(now: Date): Promise<number> {
    const due: (Due & { closesAt: Date; spotsSold: number; totalSpots: number })[] =
      await this.db.query(
        `SELECT p."id", p."title", p."artwork_key" AS "artworkKey", u."email", p."closes_at" AS "closesAt",
                (SELECT count(*)::int FROM "spots" s JOIN "roles" r ON r."id" = s."role_id"
                  WHERE r."project_id" = p."id" AND r."deleted_at" IS NULL AND s."state" = 'sold') AS "spotsSold",
                (SELECT COALESCE(sum(r."total_spots"), 0)::int FROM "roles" r
                  WHERE r."project_id" = p."id" AND r."deleted_at" IS NULL) AS "totalSpots"
           FROM "projects" p
           JOIN "creators" c ON c."id" = p."creator_id"
           JOIN "users" u ON u."id" = c."user_id"
          WHERE p."status" = 'casting_open' AND p."deleted_at" IS NULL
            AND p."closes_at" > $1 AND p."closes_at" <= $2
          ORDER BY p."closes_at"`,
        [now, new Date(now.getTime() + CASTING_CLOSING_NOTICE_HOURS * HOUR_MS)],
      );
    for (const p of due) {
      const closesAt = new Date(p.closesAt);
      await this.emails.send({
        template: 'C-E08',
        to: p.email,
        idempotencyKey: `project:${p.id}:C-E08:closing:${closesAt.toISOString()}`,
        data: {
          kind: 'closing',
          project: p.title ?? 'Your project',
          closesAt: formatTime(closesAt),
          spotsSold: p.spotsSold,
          totalSpots: p.totalSpots,
          projectUrl: this.emails.webUrl(`/studio/projects/${p.id}`),
          artworkUrl: this.images.url(p.artworkKey) ?? undefined,
        },
      });
    }
    return due.length;
  }

  private async inProduction(now: Date): Promise<number> {
    const rows: (Due & { since: Date; releaseEstimate: string | null })[] = await this.db.query(
      `SELECT p."id", p."title", p."artwork_key" AS "artworkKey", u."email",
              p."release_estimate_current"::text AS "releaseEstimate",
              GREATEST(COALESCE(p."closed_at", p."updated_at"),
                       COALESCE((SELECT max(up."sent_at") FROM "updates" up WHERE up."project_id" = p."id"),
                                '-infinity'::timestamptz)) AS "since"
         FROM "projects" p
         JOIN "creators" c ON c."id" = p."creator_id"
         JOIN "users" u ON u."id" = c."user_id"
        WHERE p."status" = 'in_production' AND p."deleted_at" IS NULL`,
    );
    let sent = 0;
    for (const p of rows) {
      const since = new Date(p.since);
      const periods = Math.floor(
        (now.getTime() - since.getTime()) / (PRODUCTION_REMINDER_DAYS * DAY_MS),
      );
      if (periods < 1) continue;
      sent++;
      await this.emails.send({
        template: 'C-E09',
        to: p.email,
        idempotencyKey: `project:${p.id}:C-E09:${since.toISOString()}:${periods}`,
        data: {
          project: p.title ?? 'Your project',
          daysInProduction: Math.floor((now.getTime() - since.getTime()) / DAY_MS),
          releaseEstimate: p.releaseEstimate ? formatMonth(p.releaseEstimate) : null,
          updatesUrl: this.emails.webUrl(`/studio/projects/${p.id}/updates`),
          artworkUrl: this.images.url(p.artworkKey) ?? undefined,
        },
      });
    }
    if (sent) this.logger.log(`Production reminders checked for ${sent} project(s)`);
    return sent;
  }
}

/** "Fri 18 Dec 2026, 18:00 UTC": the creator's time zone is not stored. */
function formatTime(date: Date): string {
  const day = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).format(date);
  return `${day}, ${time} UTC`;
}

function formatMonth(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date.slice(0, 7)}-01T00:00:00Z`));
}
