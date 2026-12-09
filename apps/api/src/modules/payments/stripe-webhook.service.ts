import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { PaymentStatus, SpotState } from '@guestrole/shared';
import Stripe from 'stripe';
import { DataSource, type EntityManager } from 'typeorm';
import { releaseOrder } from '../checkout/checkout.service';
import { OrderEvent, recordEvent } from '../events/domain-events';
import { Order } from '../orders/entities/order.entity';
import { Spot } from '../roles/entities/spot.entity';
import { ConnectService } from '../stripe/connect.service';
import { STRIPE_CONFIG, type StripeConfig } from '../stripe/stripe.config';
import { StripeGateway, toConnectAccount } from '../stripe/stripe.gateway';
import { StripeEvent } from './entities/stripe-event.entity';
import { type FulfilResult, fulfilPaidOrder } from './fulfilment';

export class WebhookSignatureError extends Error {}
export class WebhookNotConfiguredError extends Error {}

type AfterCommit = () => Promise<void>;

/**
 * Stripe webhooks (GR-15). The redirect from Checkout proves nothing; only a
 * signed event changes an order. Each event ID is inserted into stripe_events
 * in the same transaction as its effects, so a retried or replayed event is a
 * no-op, and a failure rolls both back so Stripe retries it.
 */
@Injectable()
export class StripeWebhookService {
  private readonly logger = new Logger(StripeWebhookService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(STRIPE_CONFIG) private readonly config: StripeConfig,
    private readonly stripe: StripeGateway,
    private readonly connect: ConnectService,
  ) {}

  verify(rawBody: Buffer | undefined, signature: string | undefined): Stripe.Event {
    if (!this.config.webhookSecret) throw new WebhookNotConfiguredError();
    if (!rawBody || !signature) throw new WebhookSignatureError('missing signature or body');
    try {
      return Stripe.webhooks.constructEvent(rawBody, signature, this.config.webhookSecret);
    } catch {
      throw new WebhookSignatureError('invalid signature');
    }
  }

  async process(event: Stripe.Event): Promise<{ duplicate: boolean }> {
    const after: AfterCommit[] = [];
    const duplicate = await this.db.transaction(async (em) => {
      const inserted = await em
        .createQueryBuilder()
        .insert()
        .into(StripeEvent)
        .values({
          id: event.id,
          type: event.type,
          // Typed loosely by TypeORM's deep-partial; it is stored as jsonb.
          payload: event as unknown as never,
          processedAt: new Date(),
        })
        .orIgnore()
        .returning('id')
        .execute();
      if (!(inserted.raw as unknown[]).length) return true;
      await this.dispatch(em, event, after);
      return false;
    });
    if (duplicate) {
      this.logger.log(`Duplicate Stripe event ${event.id} (${event.type}) ignored`);
      return { duplicate };
    }
    for (const task of after) await task();
    return { duplicate };
  }

  private async dispatch(em: EntityManager, event: Stripe.Event, after: AfterCommit[]) {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        const orderId = orderIdOf(session);
        if (!orderId) return;
        if (session.payment_status === 'unpaid') {
          // Delayed payment method: the result comes as async_payment_succeeded or _failed.
          await recordEvent(em, OrderEvent.PaymentProcessing, 'order', orderId);
          return;
        }
        this.afterFulfil(await fulfilPaidOrder(em, orderId, idOf(session.payment_intent)), after);
        return;
      }
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object;
        const orderId = orderIdOf(session);
        if (orderId) {
          this.afterFulfil(await fulfilPaidOrder(em, orderId, idOf(session.payment_intent)), after);
        }
        return;
      }
      case 'checkout.session.expired':
      case 'checkout.session.async_payment_failed': {
        const orderId = orderIdOf(event.data.object);
        if (!orderId) return;
        const status =
          event.type === 'checkout.session.expired' ? PaymentStatus.Expired : PaymentStatus.Failed;
        await releaseOrder(em, orderId, status, { notifyFan: true });
        return;
      }
      case 'charge.refunded': {
        const charge = event.data.object;
        const order = await this.orderByPaymentIntent(em, idOf(charge.payment_intent));
        if (!order) return;
        const fullyRefunded = charge.amount_refunded >= order.grossCents;
        await em.update(Order, order.id, {
          refundedCents: Math.min(charge.amount_refunded, order.grossCents),
          ...(fullyRefunded ? { paymentStatus: PaymentStatus.Refunded } : {}),
        });
        // A fully refunded seat goes back on sale (Daniel, 9 Dec). Only the spot
        // this order sold is touched; a late or duplicate payment never held one.
        if (fullyRefunded) await releaseSoldSpot(em, order);
        return;
      }
      case 'charge.dispute.created': {
        const dispute = event.data.object;
        const order = await this.orderByPaymentIntent(em, idOf(dispute.payment_intent));
        if (order) await em.update(Order, order.id, { paymentStatus: PaymentStatus.Disputed });
        if (order) this.logger.error(`ALERT dispute opened on order ${order.id}`);
        return;
      }
      case 'account.updated': {
        const account = toConnectAccount(event.data.object);
        after.push(async () => {
          await this.connect.applyAccount(account);
        });
        return;
      }
      default:
        // Recorded for audit; nothing else to do.
        return;
    }
  }

  /** Work that talks to Stripe runs after the commit, never inside the transaction. */
  private afterFulfil(result: FulfilResult, after: AfterCommit[]) {
    if (result.kind === 'paid' && result.paymentIntentId) {
      const { orderId, paymentIntentId } = result;
      after.push(() => this.recordFees(orderId, paymentIntentId));
    }
    if (result.kind === 'paid' && result.supersededSessionId) {
      // The fan's newer checkout must not take a second payment.
      const { orderId, supersededSessionId } = result;
      after.push(() =>
        this.stripe.expireCheckoutSession(supersededSessionId).catch((err: Error) => {
          this.logger.warn(
            `Could not expire superseded session for order ${orderId}: ${err.message}`,
          );
        }),
      );
    }
    if (result.kind === 'late') {
      const { orderId, paymentIntentId } = result;
      this.logger.error(`ALERT late payment on order ${orderId}: no spot for it, refunding`);
      after.push(() => this.refundLatePayment(orderId, paymentIntentId));
    }
  }

  /** Stores the charge, the actual Stripe fee and the creator's net. */
  async recordFees(orderId: string, paymentIntentId: string): Promise<void> {
    try {
      const { chargeId, feeCents } = await this.stripe.retrievePaymentDetails(paymentIntentId);
      const order = await this.db.getRepository(Order).findOneByOrFail({ id: orderId });
      await this.db.getRepository(Order).update(orderId, {
        stripeChargeId: chargeId,
        stripeFeeCents: feeCents,
        netCents: feeCents === null ? null : order.grossCents - order.commissionCents - feeCents,
      });
    } catch (err) {
      this.logger.error(
        `ALERT could not read fees for order ${orderId}: ${(err as Error).message}`,
      );
    }
  }

  /** Full refund of a payment that can't hold a spot (late or duplicate); X07 once it is created. */
  async refundLatePayment(orderId: string, paymentIntentId: string | null): Promise<void> {
    if (!paymentIntentId) {
      this.logger.error(`ALERT order ${orderId} needs a manual refund (no payment intent)`);
      return;
    }
    try {
      await this.stripe.refundPayment(paymentIntentId, `order:${orderId}:refund`);
      await this.db.transaction((em) =>
        recordEvent(em, OrderEvent.RefundInitiated, 'order', orderId),
      );
    } catch (err) {
      this.logger.error(`ALERT refund failed for order ${orderId}: ${(err as Error).message}`);
    }
  }

  private orderByPaymentIntent(em: EntityManager, paymentIntentId: string | null) {
    if (!paymentIntentId) return null;
    return em
      .getRepository(Order)
      .createQueryBuilder('o')
      .setLock('pessimistic_write')
      .where('o.stripePaymentIntentId = :paymentIntentId', { paymentIntentId })
      .getOne();
  }
}

function orderIdOf(session: Stripe.Checkout.Session): string | null {
  return session.metadata?.order_id ?? session.client_reference_id ?? null;
}

function idOf(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === 'string' ? ref : ref.id;
}

/** Puts the spot a refunded order bought back on sale; casting still decides if anyone can buy it. */
async function releaseSoldSpot(em: EntityManager, order: Order): Promise<void> {
  await em
    .createQueryBuilder()
    .update(Spot)
    .set({ state: SpotState.Available, orderId: null, reservedUntil: null })
    .where('id = :spotId AND order_id = :orderId AND state = :sold', {
      spotId: order.spotId,
      orderId: order.id,
      sold: SpotState.Sold,
    })
    .execute();
}
