import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { MAX_ROLE_SPOTS, PaymentStatus, ProjectStatus, SpotState } from '@guestrole/shared';
import type { EntityManager } from 'typeorm';
import { Project } from '../projects/entities/project.entity';
import { Role } from './entities/role.entity';
import { Spot } from './entities/spot.entity';

export class RoleInUseError extends ConflictException {
  constructor(reason: 'locked' | 'reserved') {
    super({
      error: reason === 'locked' ? 'role_locked' : 'role_reserved',
      message:
        reason === 'locked'
          ? 'This role has paid participants and can no longer change.'
          : 'A fan is paying for this role right now. Try again in a few minutes.',
    });
  }
}

/**
 * Fields a creator may change on a role before anyone has reserved it (GR-19
 * adds the endpoint). Adding spots is separate: see addSpots.
 */
export type RoleEdit = Partial<
  Pick<
    Role,
    | 'name'
    | 'typeLabel'
    | 'description'
    | 'promisedAppearance'
    | 'recipientDisclosure'
    | 'priceCents'
    | 'consentVersion'
    | 'totalSpots'
    | 'extras'
    | 'artworkKey'
  >
>;

/**
 * Locks a role for editing. Checkout takes the role row FOR SHARE while it
 * reserves, so an edit either waits for the reservation and then sees it, or
 * runs first and the fan pays the new price. Rejects once the role is locked
 * (paid) or has a live reservation.
 */
export async function lockRoleForEdit(em: EntityManager, roleId: string): Promise<Role> {
  const role = await em
    .getRepository(Role)
    .createQueryBuilder('r')
    .setLock('pessimistic_write')
    .where('r.id = :roleId', { roleId })
    .getOne();
  if (!role) throw new NotFoundException('Role not found');
  if (role.locked) throw new RoleInUseError('locked');
  const [{ live }] = await em.query(
    `SELECT count(*)::int AS live FROM "orders"
      WHERE "role_id" = $1 AND "payment_status" IN ($2, $3) AND "needs_refund" = false`,
    [roleId, PaymentStatus.Pending, PaymentStatus.Paid],
  );
  if (live > 0) throw new RoleInUseError('reserved');
  return role;
}

export async function editRole(em: EntityManager, roleId: string, edit: RoleEdit): Promise<Role> {
  const role = await lockRoleForEdit(em, roleId);
  if (edit.totalSpots !== undefined && edit.totalSpots !== role.totalSpots) {
    await resizeSpots(em, role, edit.totalSpots);
  }
  await em.update(Role, role.id, edit);
  return em.findOneByOrFail(Role, { id: role.id });
}

/**
 * Sets the spot count of an editable (unsold, unreserved) role: adds spot rows,
 * or removes the highest-numbered ones. Spots an old expired order points at
 * can't be deleted, so shrinking below them is refused.
 */
async function resizeSpots(em: EntityManager, role: Role, total: number) {
  if (total > role.totalSpots) {
    await em.insert(
      Spot,
      Array.from({ length: total - role.totalSpots }, (_, i) => ({
        roleId: role.id,
        spotNumber: role.totalSpots + i + 1,
        state: SpotState.Available,
      })),
    );
    return;
  }
  const removed = await em.query(
    `DELETE FROM "spots" s WHERE s."role_id" = $1 AND s."spot_number" > $2
       AND NOT EXISTS (SELECT 1 FROM "orders" o WHERE o."spot_id" = s."id")
     RETURNING s."id"`,
    [role.id, total],
  );
  const [rows] = removed as [unknown[], number];
  if (rows.length !== role.totalSpots - total) {
    throw new ConflictException({
      error: 'spots_have_history',
      message: 'Some of these spots have past checkouts. Keep at least as many spots.',
    });
  }
}

/**
 * Adds spots to a role while casting is open (team decision, 9 Dec). Allowed
 * even after sales: price and description stay locked, only capacity grows.
 * Takes the role row FOR UPDATE, so it serialises with checkouts (which hold
 * it FOR SHARE) and spot numbers never collide.
 */
export async function addSpots(em: EntityManager, roleId: string, count: number): Promise<Role> {
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    throw new BadRequestException({ error: 'invalid_spot_count' });
  }
  const role = await em
    .getRepository(Role)
    .createQueryBuilder('r')
    .setLock('pessimistic_write')
    .where('r.id = :roleId', { roleId })
    .getOne();
  if (!role) throw new NotFoundException('Role not found');
  const project = await em.findOneByOrFail(Project, { id: role.projectId });
  if (project.status !== ProjectStatus.CastingOpen) {
    // Draft roles change their spot count directly; after casting nothing grows.
    throw new ConflictException({
      error: project.status === ProjectStatus.Draft ? 'project_not_live' : 'casting_closed',
      message:
        project.status === ProjectStatus.Draft
          ? 'Edit the spot count directly while the project is a draft.'
          : 'Casting is closed for this project.',
    });
  }
  if (role.totalSpots + count > MAX_ROLE_SPOTS) {
    throw new ConflictException({
      error: 'spots_limit',
      message: `A role can have at most ${MAX_ROLE_SPOTS} spots.`,
      max: MAX_ROLE_SPOTS,
    });
  }
  const [{ max }] = await em.query(
    `SELECT coalesce(max("spot_number"), 0)::int AS max FROM "spots" WHERE "role_id" = $1`,
    [roleId],
  );
  await em.insert(
    Spot,
    Array.from({ length: count }, (_, i) => ({
      roleId,
      spotNumber: max + i + 1,
      state: SpotState.Available,
    })),
  );
  await em.update(Role, roleId, { totalSpots: role.totalSpots + count });
  return em.findOneByOrFail(Role, { id: roleId });
}
