import { CANCELLATION_REFUND, RefundReason, RefundStatus } from '@guestrole/shared';
import type { EntityManager } from 'typeorm';
import { Order } from '../orders/entities/order.entity';
import { Refund } from './entities/refund.entity';

/** What a refund of this order gives back: everything not refunded yet, less the Stripe fee if the policy keeps it. */
export function refundAmount(
  order: Pick<Order, 'grossCents' | 'refundedCents' | 'stripeFeeCents'>,
  reason: RefundReason,
): number {
  const remaining = order.grossCents - order.refundedCents;
  // A late payment never bought anything: always refunded in full.
  if (reason === RefundReason.ProjectCancelled && CANCELLATION_REFUND === 'net_of_stripe_fee') {
    return Math.max(0, remaining - (order.stripeFeeCents ?? 0));
  }
  return remaining;
}

/**
 * Records that the platform owes this order a refund, in the caller's
 * transaction (GR-24). The refund job sends it to Stripe after commit. One
 * refund per order: a second request is a no-op. Returns the refund, or null
 * when nothing is left to refund.
 */
export async function requestRefund(
  em: EntityManager,
  orderId: string,
  reason: RefundReason,
  /** Admin partial refund (GR-32): at most what is left; the default is everything the policy gives back. */
  partialCents?: number,
): Promise<Refund | null> {
  const order = await em.getRepository(Order).findOneByOrFail({ id: orderId });
  const full = refundAmount(order, reason);
  const amountCents = partialCents === undefined ? full : Math.min(partialCents, full);
  if (amountCents <= 0) return null;
  const inserted = await em
    .createQueryBuilder()
    .insert()
    .into(Refund)
    .values({
      orderId,
      amountCents,
      currency: order.currency,
      targetRefundedCents: order.refundedCents + amountCents,
      reason,
      status: RefundStatus.Pending,
    })
    .orIgnore()
    .returning('*')
    .execute();
  const row = (inserted.raw as Refund[])[0];
  return row ? em.getRepository(Refund).findOneByOrFail({ id: row.id }) : null;
}
