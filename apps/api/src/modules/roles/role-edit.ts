import { ConflictException, NotFoundException } from '@nestjs/common';
import { PaymentStatus } from '@guestrole/shared';
import type { EntityManager } from 'typeorm';
import { Role } from './entities/role.entity';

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
 * adds the endpoint). Adding spots is a separate rule (GR-19).
 */
export type RoleEdit = Partial<
  Pick<
    Role,
    'name' | 'typeLabel' | 'description' | 'promisedAppearance' | 'priceCents' | 'consentVersion'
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
  await em.update(Role, role.id, edit);
  return em.findOneByOrFail(Role, { id: role.id });
}
