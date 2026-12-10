import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { PaymentStatus, REFUND_MAX_ATTEMPTS, RefundReason, RefundStatus } from '@guestrole/shared';
import { DataSource, type EntityManager, In } from 'typeorm';
import { OrderEvent, recordEvent } from '../events/domain-events';
import { HeartbeatService } from '../ops/heartbeat.service';
import { Order } from '../orders/entities/order.entity';
import { StripeGateway } from '../stripe/stripe.gateway';
import { Refund } from './entities/refund.entity';

/** How long a claimed refund is leased to one worker before another may retry it. */
const LEASE_SECONDS = 5 * 60;

/** Backoff before retry `attempt` (1-based): 1, 2, 4 … minutes, at most an hour. */
export function retryDelayMs(attempt: number): number {
  return Math.min(60, 2 ** Math.max(0, attempt - 1)) * 60_000;
}

/** Stripe's answer when the charge has nothing left to refund (e.g. a repeat after the idempotency key expired). */
function alreadyRefunded(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'charge_already_refunded';
}

/**
 * Sends owed refunds to Stripe (GR-24) and follows them to a verified result.
 *
 * - Rows are claimed with FOR UPDATE SKIP LOCKED and leased, so several
 *   workers (and the immediate run after a cancel) never send the same row
 *   at once; the idempotency key `refund:{orderId}` makes even a repeat safe.
 * - A failure is retried with backoff; after REFUND_MAX_ATTEMPTS the refund
 *   is failed and an ALERT is logged for an admin.
 * - `requested` once Stripe accepted it (X07), `succeeded` only on Stripe's
 *   charge.refunded webhook (X08).
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly stripe: StripeGateway,
    private readonly heartbeats: HeartbeatService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'refunds' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.heartbeats.track('refunds', () => this.processDue());
  }

  /** Sends due refunds; `orderIds` limits the run to those orders (right after a cancel). */
  async processDue(
    options: { limit?: number; orderIds?: string[]; now?: Date } = {},
  ): Promise<number> {
    const now = options.now ?? new Date();
    const claimed = await this.claim(options.limit ?? 25, options.orderIds, now);
    for (const refund of claimed) await this.send(refund, now);
    return claimed.length;
  }

  private async claim(limit: number, orderIds: string[] | undefined, now: Date): Promise<Refund[]> {
    if (orderIds && !orderIds.length) return [];
    // For UPDATE … RETURNING, TypeORM's query() answers [rows, affectedCount].
    const [rows]: [{ id: string }[], number] = await this.db.query(
      `UPDATE "refunds" SET "attempts" = "attempts" + 1,
              "next_attempt_at" = $2::timestamptz + make_interval(secs => $3), "updated_at" = now()
        WHERE "id" IN (
          SELECT "id" FROM "refunds"
           WHERE "status" = 'pending' AND "next_attempt_at" <= $2::timestamptz
             AND ($4::uuid[] IS NULL OR "order_id" = ANY($4::uuid[]))
           ORDER BY "next_attempt_at"
           LIMIT $1
           FOR UPDATE SKIP LOCKED)
        RETURNING "id"`,
      [limit, now.toISOString(), LEASE_SECONDS, orderIds ?? null],
    );
    if (!rows.length) return [];
    return this.db.getRepository(Refund).findBy({ id: In(rows.map(({ id }) => id)) });
  }

  private async send(refund: Refund, now: Date): Promise<void> {
    const order = await this.db
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect('o.stripePaymentIntentId')
      .where('o.id = :id', { id: refund.orderId })
      .getOneOrFail();
    if (!order.stripePaymentIntentId) {
      await this.fail(refund, 'no payment intent on the order');
      return;
    }
    let stripeRefundId: string | null;
    try {
      ({ id: stripeRefundId } = await this.stripe.refundPayment(
        order.stripePaymentIntentId,
        `refund:${refund.orderId}`,
        refund.amountCents,
      ));
    } catch (err) {
      if (!alreadyRefunded(err)) {
        await this.retryLater(refund, now, (err as Error).message);
        return;
      }
      // Refunded before (by this key more than 24 hours ago, or by hand): charge.refunded confirms it.
      this.logger.warn(
        `Refund ${refund.id}: charge already refunded on Stripe; waiting for its webhook`,
      );
      stripeRefundId = null;
    }
    await this.markRequested(refund.id, stripeRefundId);
  }

  /** Stripe accepted the refund: `requested` and X07, once. The webhook may already have confirmed it. */
  private async markRequested(refundId: string, stripeRefundId: string | null): Promise<void> {
    await this.db.transaction(async (em) => {
      const refund = await em
        .getRepository(Refund)
        .createQueryBuilder('r')
        .setLock('pessimistic_write')
        .where('r.id = :refundId', { refundId })
        .getOneOrFail();
      if (refund.requestedAt) return;
      await em.update(Refund, refund.id, {
        requestedAt: new Date(),
        stripeRefundId: refund.stripeRefundId ?? stripeRefundId,
        lastError: null,
        ...(refund.status === RefundStatus.Pending ? { status: RefundStatus.Requested } : {}),
      });
      await recordEvent(em, OrderEvent.RefundInitiated, 'order', refund.orderId, {
        refundId: refund.id,
        amountCents: refund.amountCents,
        currency: refund.currency,
      });
    });
  }

  private async retryLater(refund: Refund, now: Date, message: string): Promise<void> {
    if (refund.attempts >= REFUND_MAX_ATTEMPTS) {
      await this.fail(refund, message);
      return;
    }
    this.logger.warn(`Refund ${refund.id} attempt ${refund.attempts} failed; retrying`);
    await this.db.getRepository(Refund).update(
      { id: refund.id, status: RefundStatus.Pending },
      {
        lastError: message.slice(0, 500),
        nextAttemptAt: new Date(now.getTime() + retryDelayMs(refund.attempts)),
      },
    );
  }

  private async fail(refund: Refund, message: string): Promise<void> {
    this.logger.error(
      `ALERT refund ${refund.id} for order ${refund.orderId} failed; needs an admin`,
    );
    await this.db.transaction(async (em) => {
      const updated = await em.update(
        Refund,
        { id: refund.id, status: RefundStatus.Pending },
        { status: RefundStatus.Failed, lastError: message.slice(0, 500) },
      );
      if (updated.affected) {
        await recordEvent(em, OrderEvent.RefundFailed, 'order', refund.orderId, {
          refundId: refund.id,
        });
      }
    });
  }

  /**
   * charge.refunded (GR-15 webhook, in its transaction). `amountRefunded` is
   * the charge's cumulative total. Confirms the order's refund once the total
   * reaches its target (X08), and marks the order refunded. Returns whether the
   * order is now refunded, so the webhook can put its spot back on sale.
   */
  async onChargeRefunded(
    em: EntityManager,
    order: Order,
    amountRefunded: number,
  ): Promise<boolean> {
    const refundedCents = Math.min(amountRefunded, order.grossCents);
    const refund = await em
      .getRepository(Refund)
      .createQueryBuilder('r')
      .setLock('pessimistic_write')
      .where('r.orderId = :orderId', { orderId: order.id })
      .getOne();
    const confirmed =
      !!refund &&
      refund.status !== RefundStatus.Succeeded &&
      refundedCents >= refund.targetRefundedCents;
    if (refund && confirmed) {
      await em.update(Refund, refund.id, {
        status: RefundStatus.Succeeded,
        succeededAt: new Date(),
        lastError: null,
      });
      await recordEvent(em, OrderEvent.RefundConfirmed, 'order', order.id, {
        refundId: refund.id,
        amountCents: refund.amountCents,
        currency: refund.currency,
      });
    }
    // An admin's partial refund (GR-32) is goodwill: the fan stays in the cast and keeps the spot.
    const partialAdmin =
      !!refund &&
      refund.reason === RefundReason.Admin &&
      refund.targetRefundedCents < order.grossCents;
    const refunded =
      refundedCents >= order.grossCents ||
      (!partialAdmin && (refund?.status === RefundStatus.Succeeded || confirmed));
    await em.update(Order, order.id, {
      refundedCents,
      ...(refunded ? { paymentStatus: PaymentStatus.Refunded } : {}),
    });
    return refunded;
  }

  /** charge.refund.updated with status failed: Stripe could not return the money (e.g. closed card). */
  async onRefundFailed(
    em: EntityManager,
    stripeRefundId: string,
    reason: string | null,
  ): Promise<void> {
    const refund = await em.getRepository(Refund).findOneBy({ stripeRefundId });
    if (!refund || refund.status === RefundStatus.Failed) return;
    await em.update(Refund, refund.id, {
      status: RefundStatus.Failed,
      lastError: (reason ?? 'failed on Stripe').slice(0, 500),
    });
    await recordEvent(em, OrderEvent.RefundFailed, 'order', refund.orderId, {
      refundId: refund.id,
    });
    this.logger.error(`ALERT refund ${refund.id} for order ${refund.orderId} failed on Stripe`);
  }
}
