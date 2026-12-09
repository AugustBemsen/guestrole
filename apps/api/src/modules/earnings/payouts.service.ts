import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { PayoutRecordStatus, PayoutStatus } from '@guestrole/shared';
import { DataSource, In } from 'typeorm';
import { Order } from '../orders/entities/order.entity';
import { inLedger, ledgerLine } from './ledger';
import { Payout } from './payout.entity';

/**
 * Manual payouts (GR-26). An admin transfers on Stripe, then records the
 * payout here with the orders it covers (admin screens: GR-32). Only eligible,
 * earning orders of one creator and one currency; the amount is their net, so
 * the ledger and the payout always agree. An order is in at most one payout.
 */
@Injectable()
export class PayoutsService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async record(input: {
    adminUserId: string;
    creatorId: string;
    orderIds: string[];
    stripeTransferId?: string | null;
    status?: PayoutRecordStatus;
  }): Promise<Payout> {
    const ids = [...new Set(input.orderIds)];
    if (!ids.length) throw new UnprocessableEntityException({ error: 'no_orders' });
    return this.db.transaction(async (em) => {
      // Deleted roles included: their paid orders still earn.
      const owned: { id: string }[] = await em.query(
        `SELECT o."id" FROM "orders" o JOIN "roles" r ON r."id" = o."role_id"
           JOIN "projects" p ON p."id" = r."project_id"
          WHERE o."id" = ANY($1::uuid[]) AND p."creator_id" = $2`,
        [ids, input.creatorId],
      );
      const orders = owned.length
        ? await em
            .getRepository(Order)
            .createQueryBuilder('o')
            .setLock('pessimistic_write')
            .where('o.id IN (:...ids)', { ids: owned.map((o) => o.id) })
            .getMany()
        : [];
      if (orders.length !== ids.length) throw new NotFoundException({ error: 'order_not_found' });
      const refunds: { orderId: string; status: string; reason: string; amountCents: number }[] =
        await em.query(
          `SELECT "order_id" AS "orderId", "status", "reason", "amount_cents" AS "amountCents"
             FROM "refunds" WHERE "order_id" = ANY($1::uuid[])`,
          [ids],
        );
      const refundOf = new Map(refunds.map((r) => [r.orderId, r]));
      const already: { id: string }[] = await em.query(
        `SELECT "id" FROM "payouts" WHERE "order_ids" && $1::uuid[] AND "status" <> 'failed'`,
        [ids],
      );
      if (already.length) throw new ConflictException({ error: 'order_already_in_payout' });
      let amount = 0;
      for (const o of orders) {
        const line = inLedger(o)
          ? ledgerLine({
              ...o,
              refundStatus: refundOf.get(o.id)?.status ?? null,
              refundReason: refundOf.get(o.id)?.reason ?? null,
              refundAmountCents: refundOf.get(o.id)?.amountCents ?? null,
            })
          : null;
        if (!line || line.state !== 'earning' || o.payoutStatus !== PayoutStatus.Eligible) {
          throw new UnprocessableEntityException({ error: 'order_not_eligible', orderId: o.id });
        }
        if (line.feePending)
          throw new UnprocessableEntityException({ error: 'fee_unknown', orderId: o.id });
        amount += line.netCents;
      }
      const currencies = new Set(orders.map((o) => o.currency));
      if (currencies.size !== 1)
        throw new UnprocessableEntityException({ error: 'mixed_currencies' });
      const payout = await em.getRepository(Payout).save({
        creatorId: input.creatorId,
        orderIds: ids,
        amountCents: amount,
        currency: orders[0].currency,
        stripeTransferId: input.stripeTransferId ?? null,
        status: input.status ?? PayoutRecordStatus.Pending,
        createdBy: input.adminUserId,
      });
      if (payout.status === PayoutRecordStatus.Paid) {
        await em.update(Order, { id: In(ids) }, { payoutStatus: PayoutStatus.Paid });
      }
      return payout;
    });
  }

  /** The transfer is confirmed: the payout and its orders are paid. */
  async markPaid(payoutId: string, stripeTransferId?: string | null): Promise<Payout> {
    return this.db.transaction(async (em) => {
      const payout = await em
        .getRepository(Payout)
        .createQueryBuilder('p')
        .setLock('pessimistic_write')
        .where('p.id = :payoutId', { payoutId })
        .getOne();
      if (!payout) throw new NotFoundException('Payout not found');
      if (payout.status === PayoutRecordStatus.Paid) return payout;
      if (payout.status === PayoutRecordStatus.Failed) {
        throw new ConflictException({ error: 'payout_failed' });
      }
      await em.update(Payout, payout.id, {
        status: PayoutRecordStatus.Paid,
        ...(stripeTransferId ? { stripeTransferId } : {}),
      });
      await em.update(Order, { id: In(payout.orderIds) }, { payoutStatus: PayoutStatus.Paid });
      return em.getRepository(Payout).findOneByOrFail({ id: payout.id });
    });
  }
}
