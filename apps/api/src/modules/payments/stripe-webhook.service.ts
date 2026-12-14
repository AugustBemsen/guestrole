import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { PaymentStatus, PayoutStatus, SpotState } from '@guestrole/shared';
import Stripe from 'stripe';
import { DataSource, type EntityManager } from 'typeorm';
import { releaseOrder } from '../checkout/checkout.service';
import { EmailService } from '../emails/email.service';
import { OrderEvent, recordEvent } from '../events/domain-events';
import { Order } from '../orders/entities/order.entity';
import { Spot } from '../roles/entities/spot.entity';
import { ConnectService } from '../stripe/connect.service';
import { STRIPE_CONFIG, type StripeConfig } from '../stripe/stripe.config';
import { StripeGateway, toConnectAccount } from '../stripe/stripe.gateway';
import { StripeEvent } from './entities/stripe-event.entity';
import { type FulfilResult, fulfilPaidOrder } from './fulfilment';
import { RefundsService } from './refunds.service';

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
    private readonly refunds: RefundsService,
    private readonly emails: EmailService,
  ) {}

  verify(rawBody: Buffer | undefined, signature: string | undefined): Stripe.Event {
    if (this.config.webhookSecrets.length === 0) throw new WebhookNotConfiguredError();
    if (!rawBody || !signature) throw new WebhookSignatureError('missing signature or body');
    // Platform endpoint first, then the Connect endpoint (both may point at this URL).
    for (const secret of this.config.webhookSecrets) {
      try {
        return Stripe.webhooks.constructEvent(rawBody, signature, secret);
      } catch {
        // try the next endpoint's secret
      }
    }
    throw new WebhookSignatureError('invalid signature');
  }

  async process(event: Stripe.Event): Promise<{ duplicate: boolean; ignored?: 'other_mode' }> {
    // A live Connect endpoint also receives test-mode events (docs.stripe.com/connect/webhooks). Only events of
    // the key's own mode may change anything; the rest are acknowledged so Stripe stops sending them (GR-35).
    const liveKey = this.config.secretKey?.includes('_live_') ?? false;
    if (event.livemode !== liveKey) {
      this.logger.log(`Stripe event ${event.id} from the other mode ignored`);
      return { duplicate: false, ignored: 'other_mode' };
    }
    try {
      return await this.processOnce(event);
    } catch (err) {
      // Stripe retries a failed event; the alert key is per event, so one email per incident.
      await this.emails.alert(
        'webhook_failed',
        `stripe_event ${event.id}`,
        `${event.type}: ${(err as Error).message}`,
      );
      throw err;
    }
  }

  private async processOnce(event: Stripe.Event): Promise<{ duplicate: boolean }> {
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
        const refunded = await this.refunds.onChargeRefunded(em, order, charge.amount_refunded);
        // A refunded seat goes back on sale (Daniel, 9 Dec). Only the spot this
        // order sold is touched; a late or duplicate payment never held one.
        if (refunded) await releaseSoldSpot(em, order);
        return;
      }
      case 'charge.refund.updated': {
        const refund = event.data.object;
        if (refund.status === 'failed') {
          await this.refunds.onRefundFailed(em, refund.id, refund.failure_reason ?? null);
        }
        return;
      }
      case 'charge.dispute.created': {
        const dispute = event.data.object;
        const order = await this.orderByPaymentIntent(em, idOf(dispute.payment_intent));
        if (!order) return;
        await em.update(Order, order.id, { paymentStatus: PaymentStatus.Disputed });
        after.push(() =>
          this.emails.alert(
            'dispute_opened',
            `order ${order.id}`,
            `dispute ${dispute.id}, reason ${dispute.reason ?? 'unknown'}`,
          ),
        );
        const [inFlight]: unknown[] = await em.query(
          `SELECT 1 FROM "payouts" WHERE "order_ids" @> ARRAY[$1::uuid] AND "status" = 'pending'`,
          [order.id],
        );
        if (order.payoutStatus === PayoutStatus.Paid || inFlight) {
          // The creator has (or is being sent) this money (GR-40): recovering it is an admin decision.
          after.push(() =>
            this.emails.alert(
              'dispute_after_payout',
              `order ${order.id}`,
              `dispute ${dispute.id}; the order is in a creator payout`,
            ),
          );
        }
        return;
      }
      case 'transfer.reversed': {
        // A creator payout (GR-40) was pulled back, by an admin in the dashboard or by Stripe.
        const transfer = event.data.object;
        const [payout]: { id: string }[] = await em.query(
          `SELECT "id" FROM "payouts" WHERE "stripe_transfer_id" = $1`,
          [transfer.id],
        );
        if (!payout) return;
        after.push(() =>
          this.emails.alert(
            'transfer_reversed',
            `payout ${payout.id}`,
            `transfer ${transfer.id} reversed ${transfer.amount_reversed} of ${transfer.amount} ${transfer.currency}`,
          ),
        );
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
      const { orderId } = result;
      this.logger.warn(`Late payment on order ${orderId}: no spot for it, refunding`);
      // Sent right after commit; the refund job retries it if Stripe fails.
      after.push(async () => {
        await this.refunds.processDue({ orderIds: [orderId] });
      });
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
      // The ledger shows the fee as pending until it is read; someone should look (GR-34).
      await this.emails.alert('fee_read_failed', `order ${orderId}`, (err as Error).message);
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
