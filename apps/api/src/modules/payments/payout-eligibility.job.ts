import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { HeartbeatService } from '../ops/heartbeat.service';

/**
 * Marks creator earnings payable once the review window after release has
 * passed (GR-25): `payout_status` pending → eligible for paid orders whose
 * `eligible_at` is due. Refunded, disputed and refund-owed orders stay
 * pending. It moves no money: payouts are manual until the P0 decision.
 * Hourly, so a missed run costs an hour, not a day. Idempotent.
 */
@Injectable()
export class PayoutEligibilityJob {
  private readonly logger = new Logger(PayoutEligibilityJob.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly heartbeats: HeartbeatService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'payout-eligibility' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.heartbeats.track('payout-eligibility', () => this.run());
  }

  async run(now = new Date()): Promise<number> {
    const [rows]: [{ id: string }[], number] = await this.db.query(
      `UPDATE "orders" SET "payout_status" = 'eligible', "updated_at" = now()
        WHERE "payout_status" = 'pending' AND "eligible_at" IS NOT NULL AND "eligible_at" <= $1
          AND "payment_status" = 'paid' AND "needs_refund" = false
        RETURNING "id"`,
      [now.toISOString()],
    );
    if (rows.length) this.logger.log(`${rows.length} order(s) eligible for payout`);
    return rows.length;
  }
}
