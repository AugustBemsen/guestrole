import {
  GIFT_CLAIM_TTL_DAYS,
  MaterialAccessState,
  MaterialsStatus,
  PaymentStatus,
  PayoutStatus,
  ProjectStatus,
  RefundReason,
  SpotState,
} from '@guestrole/shared';
import type { EntityManager } from 'typeorm';
import { releaseOrder } from '../checkout/checkout.service';
import { OrderEvent, recordEvent } from '../events/domain-events';
import { Gift } from '../gifts/entities/gift.entity';
import { Material } from '../materials/entities/material.entity';
import { Order } from '../orders/entities/order.entity';
import { Participant } from '../orders/entities/participant.entity';
import { Project } from '../projects/entities/project.entity';
import { Role } from '../roles/entities/role.entity';
import { Spot } from '../roles/entities/spot.entity';
import { requestRefund } from './refunds';

export type FulfilResult =
  | {
      kind: 'paid';
      orderId: string;
      paymentIntentId: string | null;
      /** Stripe session of a newer pending order this payment replaced: expire it after commit. */
      supersededSessionId: string | null;
    }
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
 * - The fan moved on to a newer order meanwhile (paid in one tab, pressed back
 *   in another): the paid order becomes the fan's order again and the newer
 *   pending one is released. If the fan already has another paid order, this
 *   payment is a duplicate and is refunded.
 * - Already paid, refunded or disputed: nothing to do (duplicate or replay).
 *
 * Locks the participant before the order, like checkout does, so two payments
 * for one fan can't deadlock.
 */
export async function fulfilPaidOrder(
  em: EntityManager,
  orderId: string,
  paymentIntentId: string | null,
): Promise<FulfilResult> {
  const ref = await em.findOne(Order, {
    where: { id: orderId },
    select: { id: true, participantId: true },
  });
  if (!ref) return { kind: 'noop' };
  const participant = await lockParticipant(em, ref);

  const order = await em
    .getRepository(Order)
    .createQueryBuilder('o')
    .setLock('pessimistic_write')
    .where('o.id = :orderId', { orderId })
    .getOneOrFail();
  if (
    order.paymentStatus !== PaymentStatus.Pending &&
    order.paymentStatus !== PaymentStatus.Expired &&
    order.paymentStatus !== PaymentStatus.Failed
  ) {
    return { kind: 'noop' };
  }

  const otherOrderId =
    participant?.orderId && participant.orderId !== order.id ? participant.orderId : null;
  if (otherOrderId && (await isPaid(em, otherOrderId))) {
    // Charged twice for one cast record: keep the first, refund this one.
    await releaseOwnSpot(em, order);
    return markForRefund(em, order, paymentIntentId, 'duplicate');
  }

  const spotId = await claimSpot(em, order);
  if (!spotId) return markForRefund(em, order, paymentIntentId, 'spot_gone');

  await em.update(Spot, spotId, { state: SpotState.Sold, orderId: order.id, reservedUntil: null });
  await em.update(Order, order.id, {
    spotId,
    paymentStatus: PaymentStatus.Paid,
    payoutStatus: PayoutStatus.Pending,
    needsRefund: false,
    stripePaymentIntentId: paymentIntentId,
  });
  await em.update(Role, order.roleId, { locked: true });

  let supersededSessionId: string | null = null;
  if (participant) {
    if (otherOrderId) {
      // The newer order is still pending (or already ended): its spot goes back.
      const released = await releaseOrder(em, otherOrderId, PaymentStatus.Expired, {
        notifyFan: false,
      });
      supersededSessionId = released.sessionId;
    }
    await em.update(Participant, participant.id, {
      orderId: order.id,
      materialsStatus: MaterialsStatus.Submitted,
    });
    await em.update(
      Material,
      { participantId: participant.id, accessState: MaterialAccessState.PendingPayment },
      { accessState: MaterialAccessState.Available },
    );
  }
  if (order.isGift) await activateGift(em, order);
  await recordEvent(em, OrderEvent.Paid, 'order', order.id, { roleId: order.roleId });
  return { kind: 'paid', orderId: order.id, paymentIntentId, supersededSessionId };
}

/**
 * A paid mystery gift (GR-29): the claim window starts now and the recipient's participant row exists, with no
 * email yet (the recipient adds it, verifies it and uploads their own photos when they claim, GR-30).
 */
async function activateGift(em: EntityManager, order: Order) {
  const gift = await em
    .getRepository(Gift)
    .createQueryBuilder('g')
    .addSelect('g.recipientName')
    .setLock('pessimistic_write')
    .where('g.orderId = :orderId', { orderId: order.id })
    .getOne();
  if (!gift) return;
  if (!gift.claimExpiresAt) {
    await em
      .createQueryBuilder()
      .update(Gift)
      .set({ claimExpiresAt: () => `now() + interval '${GIFT_CLAIM_TTL_DAYS} days'` })
      .where('id = :id', { id: gift.id })
      .execute();
  }
  if (!(await em.getRepository(Participant).existsBy({ orderId: order.id }))) {
    const inserted = await em.getRepository(Participant).insert({
      roleId: order.roleId,
      orderId: order.id,
      name: gift.recipientName,
      email: null,
      materialsStatus: MaterialsStatus.Incomplete,
    });
    await em.update(Order, order.id, { participantId: inserted.identifiers[0].id as string });
  }
}

/** The fan the order was started for (orders before participant_id: by order_id), locked. */
async function lockParticipant(
  em: EntityManager,
  ref: Pick<Order, 'id' | 'participantId'>,
): Promise<Participant | null> {
  const qb = em.getRepository(Participant).createQueryBuilder('p').setLock('pessimistic_write');
  return ref.participantId
    ? qb.where('p.id = :id', { id: ref.participantId }).getOne()
    : qb.where('p.orderId = :orderId', { orderId: ref.id }).getOne();
}

async function isPaid(em: EntityManager, orderId: string): Promise<boolean> {
  const other = await em.findOne(Order, {
    where: { id: orderId },
    select: { id: true, paymentStatus: true, needsRefund: true },
  });
  return other?.paymentStatus === PaymentStatus.Paid && !other.needsRefund;
}

/** Frees the order's spot if it still holds the reservation. */
async function releaseOwnSpot(em: EntityManager, order: Order) {
  await em
    .createQueryBuilder()
    .update(Spot)
    .set({ state: SpotState.Available, orderId: null, reservedUntil: null })
    .where('id = :spotId AND order_id = :orderId AND state = :reserved', {
      spotId: order.spotId,
      orderId: order.id,
      reserved: SpotState.Reserved,
    })
    .execute();
}

/** Paid but must not hold a spot: flag for a full refund (done after commit). */
async function markForRefund(
  em: EntityManager,
  order: Order,
  paymentIntentId: string | null,
  reason: 'spot_gone' | 'duplicate',
): Promise<FulfilResult> {
  await em.update(Order, order.id, {
    paymentStatus: PaymentStatus.Paid,
    needsRefund: true,
    stripePaymentIntentId: paymentIntentId,
  });
  await recordEvent(em, OrderEvent.LatePayment, 'order', order.id, {
    roleId: order.roleId,
    reason,
  });
  // Owed in full; the refund job sends it after commit and retries until Stripe accepts (GR-24).
  await requestRefund(em, order.id, RefundReason.LatePayment);
  return { kind: 'late', orderId: order.id, paymentIntentId };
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
