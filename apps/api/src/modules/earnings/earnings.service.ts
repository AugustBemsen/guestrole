import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { orderRef } from '../payments/order-status.service';
import {
  inLedger,
  type LedgerLine,
  type LedgerOrderInput,
  type LedgerTotals,
  ledgerLine,
  ledgerTotals,
} from './ledger';

/** One order of the creator's ledger, as the C10 table shows it. No fan names or emails. */
export interface EarningsOrderRow {
  orderId: string;
  orderRef: string;
  /** When the order was placed. */
  date: string;
  projectId: string;
  projectTitle: string | null;
  roleName: string;
  spotNumber: number | null;
  isGift: boolean;
  currency: string;
  grossCents: number;
  commissionCents: number;
  feeCents: number;
  refundCents: number;
  disputeCents: number;
  netCents: number;
  state: LedgerLine['state'];
  /** Payout state of an earning order: pending, eligible, paid or held. */
  payout: LedgerLine['bucket'];
  feePending: boolean;
  /** When the earnings become eligible (release + review window). */
  eligibleAt: string | null;
}

export interface CreatorEarnings {
  /** Per currency. */
  totals: LedgerTotals[];
  projects: {
    projectId: string;
    title: string | null;
    status: string;
    totals: LedgerTotals[];
  }[];
  /** automatic: the daily job pays after the review window (GR-40); manual: an admin does. No withdraw button. */
  payoutMode: 'manual' | 'automatic';
  payouts: {
    id: string;
    amountCents: number;
    currency: string;
    status: string;
    orders: number;
    createdAt: string;
  }[];
}

interface OrderRow extends LedgerOrderInput {
  id: string;
  createdAt: Date;
  projectId: string;
  projectTitle: string | null;
  projectStatus: string;
  roleName: string;
  spotNumber: number | null;
  isGift: boolean;
  eligibleAt: Date | null;
}

/**
 * C10 Earnings (GR-26). Computed from orders and refunds with `ledger.ts`, per
 * project and overall. Only the creator's own orders; never fan names or emails.
 */
@Injectable()
export class EarningsService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async summary(creatorId: string): Promise<CreatorEarnings> {
    const rows = await this.rows(this.db.manager, creatorId);
    const lines = rows.map((r) => ({
      ...ledgerLine(r),
      currency: r.currency,
      projectId: r.projectId,
    }));
    const projects = new Map<string, CreatorEarnings['projects'][number]>();
    for (const r of rows) {
      if (!projects.has(r.projectId)) {
        projects.set(r.projectId, {
          projectId: r.projectId,
          title: r.projectTitle,
          status: r.projectStatus,
          totals: [],
        });
      }
    }
    for (const p of projects.values()) {
      p.totals = ledgerTotals(lines.filter((l) => l.projectId === p.projectId));
    }
    const payouts: {
      id: string;
      amountCents: number;
      currency: string;
      status: string;
      orders: number;
      createdAt: Date;
    }[] = await this.db.query(
      `SELECT "id", "amount_cents" AS "amountCents", "currency", "status",
              cardinality("order_ids") AS "orders", "created_at" AS "createdAt"
         FROM "payouts" WHERE "creator_id" = $1 ORDER BY "created_at" DESC`,
      [creatorId],
    );
    return {
      totals: ledgerTotals(lines),
      projects: [...projects.values()],
      payoutMode: process.env.PAYOUTS_AUTOMATIC === 'true' ? 'automatic' : 'manual',
      payouts: payouts.map((p) => ({ ...p, createdAt: new Date(p.createdAt).toISOString() })),
    };
  }

  /** The per-order table, newest first. */
  async orders(
    creatorId: string,
    opts: { projectId?: string; limit?: number; offset?: number } = {},
  ): Promise<{ items: EarningsOrderRow[]; total: number }> {
    const limit = opts.limit ?? 50;
    const offset = opts.offset ?? 0;
    if (limit < 1 || limit > 200 || offset < 0)
      throw new BadRequestException('limit 1–200, offset ≥ 0');
    const rows = await this.rows(this.db.manager, creatorId, opts.projectId);
    const page = rows.slice(offset, offset + limit);
    return {
      total: rows.length,
      items: page.map((r) => {
        const l = ledgerLine(r);
        return {
          orderId: r.id,
          orderRef: orderRef(r.id),
          date: r.createdAt.toISOString(),
          projectId: r.projectId,
          projectTitle: r.projectTitle,
          roleName: r.roleName,
          spotNumber: r.spotNumber,
          isGift: r.isGift,
          currency: r.currency,
          grossCents: l.grossCents,
          commissionCents: l.commissionCents,
          feeCents: l.feeCents,
          refundCents: l.refundCents,
          disputeCents: l.disputeCents,
          netCents: l.netCents,
          state: l.state,
          payout: l.bucket,
          feePending: l.feePending,
          eligibleAt: r.eligibleAt?.toISOString() ?? null,
        };
      }),
    };
  }

  /** Ledger totals of one project (C09 summary stats, reconcile script). */
  async projectTotals(
    em: EntityManager,
    creatorId: string,
    projectId: string,
  ): Promise<LedgerTotals[]> {
    const rows = await this.rows(em, creatorId, projectId);
    return ledgerTotals(rows.map((r) => ({ ...ledgerLine(r), currency: r.currency })));
  }

  /** The creator's ledger orders (charged, not a late payment), newest first. Deleted roles included. */
  private async rows(
    em: EntityManager,
    creatorId: string,
    projectId?: string,
  ): Promise<OrderRow[]> {
    const rows: OrderRow[] = await em.query(
      `SELECT o."id", o."created_at" AS "createdAt",
              o."gross_cents" AS "grossCents", o."commission_cents" AS "commissionCents",
              o."stripe_fee_cents" AS "stripeFeeCents", o."refunded_cents" AS "refundedCents",
              o."currency", o."payment_status" AS "paymentStatus", o."payout_status" AS "payoutStatus",
              o."needs_refund" AS "needsRefund", o."is_gift" AS "isGift", o."eligible_at" AS "eligibleAt",
              rf."status" AS "refundStatus", rf."reason" AS "refundReason",
              rf."amount_cents" AS "refundAmountCents",
              pr."id" AS "projectId", pr."title" AS "projectTitle", pr."status" AS "projectStatus",
              r."name" AS "roleName", s."spot_number" AS "spotNumber"
         FROM "orders" o
         JOIN "roles" r ON r."id" = o."role_id"
         JOIN "projects" pr ON pr."id" = r."project_id"
         LEFT JOIN "spots" s ON s."id" = o."spot_id"
         LEFT JOIN "refunds" rf ON rf."order_id" = o."id"
        WHERE pr."creator_id" = $1 AND ($2::uuid IS NULL OR pr."id" = $2::uuid)
          AND o."payment_status" IN ('paid', 'refunded', 'disputed') AND o."needs_refund" = false
        ORDER BY o."created_at" DESC, o."id"`,
      [creatorId, projectId ?? null],
    );
    return rows
      .map((r) => ({
        ...r,
        createdAt: new Date(r.createdAt),
        eligibleAt: r.eligibleAt ? new Date(r.eligibleAt) : null,
      }))
      .filter(inLedger);
  }
}
