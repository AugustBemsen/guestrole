import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/**
 * A restricted creator (GR-32, Nai 11 Dec) takes no new purchases: no new drafts, checkouts or gift
 * checkouts, and their public profile and casting pages are hidden. Existing fans keep their casting links,
 * materials, updates and support.
 */
export function creatorUnavailable() {
  return new ConflictException({
    error: 'creator_unavailable',
    message: 'This creator is not taking new casting right now.',
  });
}

/**
 * Reads the project's creator FOR SHARE and refuses a restricted one. Checkouts take it after the project
 * (lock order role, project, creator); restricting takes the creator FOR UPDATE, so a checkout either commits
 * before the restriction (and its pending order is then released by it) or sees the restriction.
 */
export async function assertCreatorSelling(em: EntityManager, creatorId: string): Promise<void> {
  const [row]: { restrictedAt: Date | null }[] = await em.query(
    `SELECT "restricted_at" AS "restrictedAt" FROM "creators" WHERE "id" = $1 FOR SHARE`,
    [creatorId],
  );
  if (!row || row.restrictedAt) throw creatorUnavailable();
}
