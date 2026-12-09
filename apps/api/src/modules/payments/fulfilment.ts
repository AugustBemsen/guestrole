import {
  MaterialAccessState,
  MaterialsStatus,
  PaymentStatus,
  PayoutStatus,
  ProjectStatus,
  SpotState,
} from '@guestrole/shared';
import type { EntityManager } from 'typeorm';
import { OrderEvent, recordEvent } from '../events/domain-events';
import { Material } from '../materials/entities/material.entity';
import { Order } from '../orders/entities/order.entity';
import { Participant } from '../orders/entities/participant.entity';
import { Project } from '../projects/entities/project.entity';
import { Role } from '../roles/entities/role.entity';
import { Spot } from '../roles/entities/spot.entity';

export type FulfilResult =
  | { kind: 'paid'; orderId: string; paymentIntentId: string | null }
  | { kind: 'late'; orderId: string; paymentIntentId: string | null }
  | { kind: 'noop' };

/**
 * Records a verified payment for an order, inside the webhook transaction.
 *
 * - The order still holds its reserved spot: the spot is sold, the role locked,
 *   the participant's materials become available to the creator.
 * - The reservation was released (late payment): the order takes its old spot
 *   or another free spot of the role if casting is still open; otherwise it is
 *   marked paid with needs_refund and never takes a spot. Never oversells.
 * - Already paid, refunded or disputed: nothing to do (duplicate or replay).
 */
export async function fulfilPaidOrder(
  em: EntityManager,
  orderId: string,
  paymentIntentId: string | null,
): Promise<FulfilResult> {
  const order = await em
    .getRepository(Order)
    .createQueryBuilder('o')
    .setLock('pessimistic_write')
    .where('o.id = :orderId', { orderId })
    .getOne();
  if (!order) return { kind: 'noop' };
  if (
    order.paymentStatus !== PaymentStatus.Pending &&
    order.paymentStatus !== PaymentStatus.Expired &&
    order.paymentStatus !== PaymentStatus.Failed
  ) {
    return { kind: 'noop' };
  }

  const spotId = await claimSpot(em, order);
  if (!spotId) {
    await em.update(Order, order.id, {
      paymentStatus: PaymentStatus.Paid,
      needsRefund: true,
      stripePaymentIntentId: paymentIntentId,
    });
    await recordEvent(em, OrderEvent.LatePayment, 'order', order.id, { roleId: order.roleId });
    return { kind: 'late', orderId: order.id, paymentIntentId };
  }

  await em.update(Spot, spotId, { state: SpotState.Sold, orderId: order.id, reservedUntil: null });
  await em.update(Order, order.id, {
    spotId,
    paymentStatus: PaymentStatus.Paid,
    payoutStatus: PayoutStatus.Pending,
    needsRefund: false,
    stripePaymentIntentId: paymentIntentId,
  });
  await em.update(Role, order.roleId, { locked: true });

  const participant = await em.findOneBy(Participant, { orderId: order.id });
  if (participant) {
    await em.update(Participant, participant.id, { materialsStatus: MaterialsStatus.Submitted });
    await em.update(
      Material,
      { participantId: participant.id, accessState: MaterialAccessState.PendingPayment },
      { accessState: MaterialAccessState.Available },
    );
  }
  await recordEvent(em, OrderEvent.Paid, 'order', order.id, { roleId: order.roleId });
  return { kind: 'paid', orderId: order.id, paymentIntentId };
}

/** The spot this payment can have, locked; null if none (late payment with nothing free). */
async function claimSpot(em: EntityManager, order: Order): Promise<string | null> {
  const [own] = await em.query(
    `SELECT "id", "state", "order_id" FROM "spots" WHERE "id" = $1 FOR UPDATE`,
    [order.spotId],
  );
  if (own && own.state === SpotState.Reserved && own.order_id === order.id) return own.id as string;

  // Released before the payment landed: only take a spot while casting is still open.
  const role = await em.findOneByOrFail(Role, { id: order.roleId });
  const project = await em.findOneByOrFail(Project, { id: role.projectId });
  if (project.status !== ProjectStatus.CastingOpen) return null;

  if (own && own.state === SpotState.Available) return own.id as string;
  const [free] = await em.query(
    `SELECT "id" FROM "spots" WHERE "role_id" = $1 AND "state" = 'available'
      ORDER BY "spot_number" LIMIT 1 FOR UPDATE SKIP LOCKED`,
    [order.roleId],
  );
  return (free?.id as string | undefined) ?? null;
}
