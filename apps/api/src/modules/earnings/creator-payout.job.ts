import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { PayoutRecordStatus, PayoutStatus } from '@guestrole/shared';
import { DataSource, In, type EntityManager } from 'typeorm';
import { EmailService } from '../emails/email.service';
import { HeartbeatService } from '../ops/heartbeat.service';
import { Order } from '../orders/entities/order.entity';
import { StripeGateway, type Transfer } from '../stripe/stripe.gateway';
import { inLedger, ledgerLine } from './ledger';
import { Payout } from './payout.entity';
import { PayoutsService } from './payouts.service';

/** Transfer errors Stripe may not have seen (network, 5xx, rate limit) are retried this many times. */
export const PAYOUT_MAX_ATTEMPTS = 5;
/** A runner owns a payout this long while it talks to Stripe, so two runners never transfer it at once. */
const LEASE_SECONDS = 5 * 60;

/**
 * Orders the job may pay, as SQL over `orders o`, `projects p` and `creators c`.
 * Eligible after the review window (GR-25), still paid, fee known, not owed back,
 * not in another payout. The creator is not restricted, not paused by an admin
 * and Stripe can receive transfers. Refunds and disputes are checked again with
 * the ledger, so the amount is the same net the creator sees in Studio.
 */
const PAYABLE = `
  o."payout_status" = 'eligible' AND o."payment_status" = 'paid' AND o."needs_refund" = false
  AND o."stripe_fee_cents" IS NOT NULL
  AND c."restricted_at" IS NULL AND c."payouts_paused_at" IS NULL
  AND c."stripe_ready" = true AND c."stripe_account_id" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "payouts" py WHERE py."order_ids" @> ARRAY[o."id"] AND py."status" <> 'failed'
  )`;

const FROM_ORDERS = `"orders" o JOIN "roles" r ON r."id" = o."role_id"
  JOIN "projects" p ON p."id" = r."project_id" JOIN "creators" c ON c."id" = p."creator_id"`;

export interface PayoutRunResult {
  created: number;
  paid: number;
  failed: number;
  retrying: number;
}

/**
 * Automatic creator payouts (GR-40, decision 11 Dec: Stripe Connect, paid after
 * release and the seven-day review, GuestRole keeps 10% plus Stripe fees).
 *
 * Daily: for each creator and currency, one payout row for all payable orders
 * (amount = sum of their ledger net), then one Stripe Transfer with
 * `transfer_group = payout:{id}` and idempotency key `payout:{id}`. Success
 * marks the payout and its orders paid (C-E13 reports it the next morning).
 * A rejected transfer fails the payout, holds its orders and alerts the admin;
 * an error Stripe may not have seen leaves it pending for the next run, which
 * first looks the transfer up by its group, so a lost response never pays twice
 * (Stripe idempotency keys only last 24 hours).
 */
@Injectable()
export class CreatorPayoutJob {
  private readonly logger = new Logger(CreatorPayoutJob.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly stripe: StripeGateway,
    private readonly payouts: PayoutsService,
    private readonly emails: EmailService,
    private readonly heartbeats: HeartbeatService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_10AM, { name: 'creator-payouts' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    // Still beats when switched off, so /api/health/jobs does not report it stale.
    await this.heartbeats.track('creator-payouts', async () => {
      if (process.env.PAYOUTS_AUTOMATIC === 'true') await this.run();
    });
  }

  /** Retries unfinished payouts, then pays what is payable. `creatorId` limits both to one creator. */
  async run(opts: { creatorId?: string } = {}): Promise<PayoutRunResult> {
    const result: PayoutRunResult = { created: 0, paid: 0, failed: 0, retrying: 0 };
    const unfinished: { id: string }[] = await this.db.query(
      `SELECT "id" FROM "payouts" WHERE "status" = 'pending' AND "created_by" IS NULL
         AND ($1::uuid IS NULL OR "creator_id" = $1) ORDER BY "created_at"`,
      [opts.creatorId ?? null],
    );
    for (const { id } of unfinished) await this.settle(id, result);

    const groups: { creatorId: string; currency: string }[] = await this.db.query(
      `SELECT DISTINCT p."creator_id" AS "creatorId", o."currency" FROM ${FROM_ORDERS}
        WHERE ${PAYABLE} AND ($1::uuid IS NULL OR p."creator_id" = $1)`,
      [opts.creatorId ?? null],
    );
    for (const g of groups) {
      const payoutId = await this.createPayout(g.creatorId, g.currency).catch((err: unknown) => {
        this.logger.error(`Payout for creator ${g.creatorId} not created: ${message(err)}`);
        return null;
      });
      if (!payoutId) continue;
      result.created++;
      await this.settle(payoutId, result);
    }
    if (result.created || result.failed || result.retrying) {
      this.logger.log(
        `payouts: ${result.created} created, ${result.paid} paid, ${result.failed} failed, ${result.retrying} retrying`,
      );
    }
    return result;
  }

  /**
   * One payout row for a creator's payable orders in one currency. The creator row is locked FOR UPDATE first, so
   * two runners take turns and the second, reading after the first commits, finds the orders already taken.
   */
  private async createPayout(creatorId: string, currency: string): Promise<string | null> {
    return this.db.transaction(async (em) => {
      const [creator]: { id: string }[] = await em.query(
        `SELECT "id" FROM "creators" WHERE "id" = $1 FOR UPDATE`,
        [creatorId],
      );
      if (!creator) return null;
      const rows: { id: string }[] = await em.query(
        `SELECT o."id" FROM ${FROM_ORDERS}
          WHERE ${PAYABLE} AND p."creator_id" = $1 AND o."currency" = $2
          ORDER BY o."created_at" LIMIT 1000 FOR UPDATE OF o`,
        [creatorId, currency],
      );
      if (!rows.length) return null;
      const orders = await em.getRepository(Order).findBy({ id: In(rows.map((r) => r.id)) });
      const refunds: { orderId: string; status: string; reason: string; amountCents: number }[] =
        await em.query(
          `SELECT "order_id" AS "orderId", "status", "reason", "amount_cents" AS "amountCents"
             FROM "refunds" WHERE "order_id" = ANY($1::uuid[])`,
          [orders.map((o) => o.id)],
        );
      const refundOf = new Map(refunds.map((r) => [r.orderId, r]));
      const included: string[] = [];
      let amount = 0;
      for (const o of orders) {
        if (!inLedger(o)) continue;
        const refund = refundOf.get(o.id);
        const line = ledgerLine({
          ...o,
          refundStatus: refund?.status ?? null,
          refundReason: refund?.reason ?? null,
          refundAmountCents: refund?.amountCents ?? null,
        });
        // Refunding, refunded and disputed orders earn nothing now; they wait (or never pay).
        if (line.state !== 'earning' || line.feePending) continue;
        included.push(o.id);
        amount += line.netCents;
      }
      if (!included.length) return null;
      if (amount <= 0) {
        // Partial refunds took more than the rest earned: nothing to send, an admin decides.
        await this.emails.alert(
          'payout_failed',
          `creator ${creatorId} ${currency}`,
          `net ${amount} for ${included.length} order(s), not transferred`,
        );
        return null;
      }
      const payout = await em.getRepository(Payout).save({
        creatorId,
        orderIds: included,
        amountCents: amount,
        currency,
        stripeTransferId: null,
        status: PayoutRecordStatus.Pending,
        createdBy: null,
      });
      return payout.id;
    });
  }

  /** Makes (or finds) the Stripe transfer for a pending payout and records the outcome. */
  private async settle(payoutId: string, result: PayoutRunResult): Promise<void> {
    const [leased]: [{ id: string }[], number] = await this.db.query(
      `UPDATE "payouts" SET "leased_until" = now() + make_interval(secs => $2)
        WHERE "id" = $1 AND "status" = 'pending' AND "created_by" IS NULL
          AND ("leased_until" IS NULL OR "leased_until" <= now())
        RETURNING "id"`,
      [payoutId, LEASE_SECONDS],
    );
    if (!leased.length) return; // Another runner has it, or it is settled.
    const payout = await this.db.getRepository(Payout).findOneByOrFail({ id: payoutId });
    const [account]: { stripeAccountId: string | null }[] = await this.db.query(
      `SELECT "stripe_account_id" AS "stripeAccountId" FROM "creators" WHERE "id" = $1`,
      [payout.creatorId],
    );
    const group = `payout:${payout.id}`;
    let transfer: Transfer;
    try {
      if (!account?.stripeAccountId)
        throw new PermanentPayoutError('creator has no Stripe account');
      transfer =
        (await this.stripe.findTransferByGroup(group)) ??
        (await this.stripe.createTransfer({
          destination: account.stripeAccountId,
          amountCents: payout.amountCents,
          currency: payout.currency,
          transferGroup: group,
          idempotencyKey: group,
          metadata: { payoutId: payout.id, creatorId: payout.creatorId },
        }));
      if (transfer.amountCents !== payout.amountCents || transfer.currency !== payout.currency) {
        // Never expected: the group is ours. Do not mark it paid on a mismatch.
        throw new PermanentPayoutError(
          `transfer ${transfer.id} is ${transfer.amountCents} ${transfer.currency}`,
        );
      }
    } catch (err) {
      await this.onError(payout, err, result);
      return;
    }
    await this.payouts.markPaid(payout.id, transfer.id);
    result.paid++;
  }

  private async onError(payout: Payout, err: unknown, result: PayoutRunResult): Promise<void> {
    const detail = message(err).slice(0, 500);
    const attempts = payout.attempts + 1;
    if (!isPermanent(err) && attempts < PAYOUT_MAX_ATTEMPTS) {
      // Stripe may or may not have made it: try again next run, after looking it up by group.
      await this.db.query(
        `UPDATE "payouts" SET "attempts" = $2, "last_error" = $3, "leased_until" = NULL, "updated_at" = now()
          WHERE "id" = $1`,
        [payout.id, attempts, detail],
      );
      result.retrying++;
      this.logger.warn(`Payout ${payout.id} transfer attempt ${attempts} failed: ${detail}`);
      return;
    }
    await this.db.transaction((em) => failPayout(em, payout.id, attempts, detail));
    result.failed++;
    await this.emails.alert('payout_failed', `payout ${payout.id}`, detail);
  }
}

/** Marks a payout failed and holds its orders for an admin (retry with POST /admin/payouts/:id/retry). */
export async function failPayout(
  em: EntityManager,
  payoutId: string,
  attempts: number,
  detail: string,
): Promise<void> {
  const [rows]: [{ orderIds: string[] }[], number] = await em.query(
    `UPDATE "payouts" SET "status" = 'failed', "attempts" = $2, "last_error" = $3, "updated_at" = now()
      WHERE "id" = $1 AND "status" = 'pending' RETURNING "order_ids" AS "orderIds"`,
    [payoutId, attempts, detail],
  );
  if (!rows.length) return;
  await em.update(
    Order,
    { id: In(rows[0]!.orderIds), payoutStatus: PayoutStatus.Eligible },
    { payoutStatus: PayoutStatus.Held },
  );
}

class PermanentPayoutError extends Error {}

/** Stripe answered and refused (bad request, permissions, account): retrying the same call cannot help. */
function isPermanent(err: unknown): boolean {
  if (err instanceof PermanentPayoutError) return true;
  const e = err as { type?: string; code?: string } | null;
  if (e?.code === 'balance_insufficient') return false; // Funds arrive later: retry.
  return e?.type === 'StripeInvalidRequestError' || e?.type === 'StripePermissionError';
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
