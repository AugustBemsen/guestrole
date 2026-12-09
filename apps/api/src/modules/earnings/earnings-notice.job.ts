import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EmailService } from '../emails/email.service';
import { HeartbeatService } from '../ops/heartbeat.service';

interface Changed {
  id: string;
  creatorId: string;
  email: string;
  payoutStatus: 'eligible' | 'paid';
  currency: string;
  netCents: number | null;
}

/**
 * C-E13 (GR-26): once a day, each creator gets one email about the orders
 * that became eligible or were paid since the last one, with amounts per
 * currency. The idempotency key is derived from the exact orders and states,
 * so a rerun never sends the same notice twice.
 */
@Injectable()
export class EarningsNoticeJob {
  private readonly logger = new Logger(EarningsNoticeJob.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly emails: EmailService,
    private readonly heartbeats: HeartbeatService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_9AM, { name: 'earnings-notices' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.heartbeats.track('earnings-notices', async () => {
      await this.run();
    });
  }

  async run(): Promise<{ creators: number; orders: number }> {
    const changed: Changed[] = await this.db.query(
      `SELECT o."id", pr."creator_id" AS "creatorId", u."email", o."payout_status" AS "payoutStatus",
              o."currency", o."net_cents" - COALESCE(rf."amount_cents", 0) AS "netCents"
         FROM "orders" o
         JOIN "roles" r ON r."id" = o."role_id"
         JOIN "projects" pr ON pr."id" = r."project_id"
         JOIN "creators" c ON c."id" = pr."creator_id"
         JOIN "users" u ON u."id" = c."user_id"
         LEFT JOIN "refunds" rf ON rf."order_id" = o."id"
                               AND rf."status" IN ('pending', 'requested', 'succeeded')
        WHERE o."payout_status" IN ('eligible', 'paid')
          AND o."payout_notified_status" IS DISTINCT FROM o."payout_status"::text
          -- Only orders still earning: not refunded, refunding or disputed (ledger.ts). An admin's partial
          -- refund (GR-32) keeps the order earning, less the refunded part.
          AND o."payment_status" = 'paid' AND o."needs_refund" = false
          AND ((rf."id" IS NULL AND o."refunded_cents" = 0)
               OR (rf."reason" = 'admin' AND rf."amount_cents" < o."gross_cents"))
        ORDER BY pr."creator_id", o."id"`,
    );
    const byCreator = new Map<string, Changed[]>();
    for (const c of changed) byCreator.set(c.creatorId, [...(byCreator.get(c.creatorId) ?? []), c]);

    for (const [creatorId, orders] of byCreator) {
      const lines = new Map<
        string,
        { status: 'eligible' | 'paid'; currency: string; amountCents: number; orders: number }
      >();
      for (const o of orders) {
        const key = `${o.payoutStatus}:${o.currency}`;
        const line = lines.get(key) ?? {
          status: o.payoutStatus,
          currency: o.currency,
          amountCents: 0,
          orders: 0,
        };
        line.amountCents += o.netCents ?? 0;
        line.orders++;
        lines.set(key, line);
      }
      const digest = createHash('sha256')
        .update(orders.map((o) => `${o.id}:${o.payoutStatus}`).join(','))
        .digest('hex')
        .slice(0, 16);
      await this.emails.send({
        template: 'C-E13',
        to: orders[0].email,
        idempotencyKey: `earnings:${creatorId}:${digest}`,
        data: { lines: [...lines.values()], earningsUrl: this.emails.webUrl('/studio/earnings') },
      });
      // Mark exactly the states we told the creator about.
      for (const status of ['eligible', 'paid'] as const) {
        const ids = orders.filter((o) => o.payoutStatus === status).map((o) => o.id);
        if (!ids.length) continue;
        await this.db.query(
          `UPDATE "orders" SET "payout_notified_status" = $2
            WHERE "id" = ANY($1::uuid[]) AND "payout_status" = $2::payout_status`,
          [ids, status],
        );
      }
    }
    if (byCreator.size) this.logger.log(`Earnings notices for ${byCreator.size} creator(s)`);
    return { creators: byCreator.size, orders: changed.length };
  }
}
