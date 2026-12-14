import { MaterialAccessState, PaymentStatus, ProjectStatus } from '@guestrole/shared';
import type { EntityManager } from 'typeorm';

/** Rows that count as the slot's file for someone (fan, creator or, after a cancel, the fan only). */
const LIVE_STATES = [
  MaterialAccessState.PendingPayment,
  MaterialAccessState.Available,
  MaterialAccessState.Revoked,
];

/**
 * Locks the participant row. Every write that decides which file is current in a slot (confirm, the scan result,
 * fulfilment) takes this lock first, so versions and supersede never interleave.
 */
export async function lockParticipant(em: EntityManager, participantId: string): Promise<void> {
  await em.query(`SELECT 1 FROM "participants" WHERE "id" = $1 FOR UPDATE`, [participantId]);
}

/** The next version number in a slot: one above every file ever verified there, rejected ones included. */
export async function nextVersion(
  em: EntityManager,
  participantId: string,
  slot: string,
): Promise<number> {
  const [{ max }]: { max: number | null }[] = await em.query(
    `SELECT MAX("version") AS "max" FROM "materials"
      WHERE "participant_id" = $1 AND "slot" = $2 AND "verified_at" IS NOT NULL`,
    [participantId, slot],
  );
  return (max ?? 0) + 1;
}

/**
 * Makes a verified (and, with scanning on, clean) file the current one in its slot (GR-12, GR-39). The caller
 * holds the participant lock. The project is read FOR SHARE after it (lock order participant, then project, like
 * checkout), so a cancel that commits first revokes nothing we then reopen, and one that commits later revokes
 * this file too.
 *
 * - A newer file already current in the slot wins: this one is superseded at once (scans can finish out of order).
 * - Otherwise older current files are superseded, and this one is available when the order is paid, pending payment
 *   before that, and revoked when the project was cancelled.
 */
export async function promoteMaterial(
  em: EntityManager,
  m: { id: string; participantId: string; slot: string; version: number },
): Promise<MaterialAccessState> {
  const [ctx]: { paymentStatus: PaymentStatus | null; projectStatus: ProjectStatus }[] =
    await em.query(
      `SELECT o."payment_status" AS "paymentStatus", pr."status" AS "projectStatus"
         FROM "participants" p
         JOIN "roles" r ON r."id" = p."role_id"
         JOIN "projects" pr ON pr."id" = r."project_id"
         LEFT JOIN "orders" o ON o."id" = p."order_id"
        WHERE p."id" = $1
        FOR SHARE OF pr`,
      [m.participantId],
    );
  const [newer]: unknown[] = await em.query(
    `SELECT 1 FROM "materials"
      WHERE "participant_id" = $1 AND "slot" = $2 AND "id" <> $3 AND "verified_at" IS NOT NULL
        AND "deleted_at" IS NULL AND "access_state" = ANY($4::material_access_state[]) AND "version" > $5
      LIMIT 1`,
    [m.participantId, m.slot, m.id, LIVE_STATES, m.version],
  );
  if (newer) {
    await em.query(
      `UPDATE "materials" SET "access_state" = $2, "new_for_creator" = false, "updated_at" = now() WHERE "id" = $1`,
      [m.id, MaterialAccessState.Superseded],
    );
    return MaterialAccessState.Superseded;
  }
  await em.query(
    `UPDATE "materials" SET "access_state" = $5, "updated_at" = now()
      WHERE "participant_id" = $1 AND "slot" = $2 AND "id" <> $3 AND "verified_at" IS NOT NULL
        AND "access_state" IN ('pending_payment', 'available') AND "version" < $4`,
    [m.participantId, m.slot, m.id, m.version, MaterialAccessState.Superseded],
  );
  const paid = ctx?.paymentStatus === PaymentStatus.Paid;
  const state =
    ctx?.projectStatus === ProjectStatus.Cancelled
      ? MaterialAccessState.Revoked
      : paid
        ? MaterialAccessState.Available
        : MaterialAccessState.PendingPayment;
  // new_for_creator was set at confirm (uploaded by a paid cast member, GR-20); it only shows once available.
  await em.query(
    `UPDATE "materials" SET "access_state" = $2, "new_for_creator" = "new_for_creator" AND $3,
            "updated_at" = now() WHERE "id" = $1 AND "deleted_at" IS NULL`,
    [m.id, state, state === MaterialAccessState.Available],
  );
  return state;
}
