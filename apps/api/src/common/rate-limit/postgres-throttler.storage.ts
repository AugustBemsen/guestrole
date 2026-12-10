import type { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { DataSource } from 'typeorm';

/**
 * Rate-limit counters in Postgres (GR-34), so limits hold across restarts and API instances. One row per
 * throttler key: hits in the current window, when the window ends, and when a block ends. The update is a single
 * atomic upsert, so concurrent requests never lose a hit. Expired rows are removed by the cleanup job.
 */
export class PostgresThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly db: DataSource) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    _throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    // A window restarts once it has ended and no block is running.
    const fresh = `(r."expires_at" <= now() AND (r."blocked_until" IS NULL OR r."blocked_until" <= now()))`;
    const hits = `CASE WHEN ${fresh} THEN 1 ELSE r."hits" + 1 END`;
    const [row]: { hits: number; expiresIn: number; blockedIn: number }[] = await this.db.query(
      `INSERT INTO "rate_limits" AS r ("key", "hits", "expires_at")
       VALUES ($1, 1, now() + make_interval(secs => $2::double precision / 1000))
       ON CONFLICT ("key") DO UPDATE SET
         "hits" = ${hits},
         "expires_at" = CASE WHEN ${fresh}
                             THEN now() + make_interval(secs => $2::double precision / 1000)
                             ELSE r."expires_at" END,
         "blocked_until" = CASE
           WHEN ${hits} > $3 AND (r."blocked_until" IS NULL OR r."blocked_until" <= now())
             THEN now() + make_interval(secs => $4::double precision / 1000)
           WHEN ${fresh} THEN NULL
           ELSE r."blocked_until" END
       RETURNING "hits",
         GREATEST(0, CEIL(EXTRACT(EPOCH FROM ("expires_at" - now()))))::int AS "expiresIn",
         GREATEST(0, CEIL(EXTRACT(EPOCH FROM (COALESCE("blocked_until", now()) - now()))))::int AS "blockedIn"`,
      [key, ttl, limit, blockDuration],
    );
    // A first request over a limit of 0 is blocked too.
    const isBlocked = row.blockedIn > 0 || row.hits > limit;
    return {
      totalHits: row.hits,
      timeToExpire: row.expiresIn,
      isBlocked,
      timeToBlockExpire: isBlocked ? Math.max(row.blockedIn, 1) : 0,
    };
  }
}

/** Removes counters whose window and block both ended over an hour ago (cleanup job). */
export async function removeExpiredRateLimits(db: DataSource): Promise<number> {
  const [, count]: [unknown, number] = await db.query(
    `DELETE FROM "rate_limits"
      WHERE "expires_at" < now() - interval '1 hour'
        AND ("blocked_until" IS NULL OR "blocked_until" < now() - interval '1 hour')`,
  );
  return count;
}
