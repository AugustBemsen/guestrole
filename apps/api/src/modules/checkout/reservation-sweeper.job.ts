import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { PaymentStatus } from '@guestrole/shared';
import { DataSource } from 'typeorm';
import { HeartbeatService } from '../ops/heartbeat.service';
import { CheckoutService } from './checkout.service';

/**
 * Frees spots whose reservation ran out without a paid order (GR-14). The
 * checkout.session.expired webhook (GR-15) usually gets there first; this
 * catches missed or late webhooks. Releasing only touches pending orders, so
 * it never undoes a payment.
 */
@Injectable()
export class ReservationSweeperJob {
  private readonly logger = new Logger(ReservationSweeperJob.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly checkout: CheckoutService,
    private readonly heartbeats: HeartbeatService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES, { name: 'reservation-sweeper' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.heartbeats.track('reservation-sweeper', () => this.run());
  }

  async run(now = new Date()): Promise<number> {
    const due: { id: string }[] = await this.db.query(
      `SELECT "id" FROM "orders"
        WHERE "payment_status" = $1 AND "reservation_expires_at" < $2
        ORDER BY "reservation_expires_at"
        LIMIT 200`,
      [PaymentStatus.Pending, now],
    );
    let released = 0;
    for (const { id } of due) {
      try {
        if (await this.checkout.release(id, PaymentStatus.Expired)) released++;
      } catch (err) {
        this.logger.error(`Releasing order ${id} failed`, (err as Error).message);
      }
    }
    if (released) this.logger.log(`Released ${released} expired reservations`);
    return released;
  }
}
