import type { EntityManager } from 'typeorm';
import type { ChargeSummary, StripeGateway } from '../stripe/stripe.gateway';

/** One mismatch between the database and Stripe. Order IDs only: no fan data. */
export interface ReconcileDifference {
  orderId: string;
  field: 'charge' | 'currency' | 'amount' | 'refunded' | 'fee' | 'disputed';
  db: string | number | boolean | null;
  stripe: string | number | boolean | null;
}

export interface ReconcileTotals {
  currency: string;
  orders: number;
  chargedCents: number;
  refundedCents: number;
  feeCents: number;
  disputedOrders: number;
}

export interface ReconcileReport {
  projectId: string;
  orders: number;
  db: ReconcileTotals[];
  stripe: ReconcileTotals[];
  differences: ReconcileDifference[];
}

interface DbPayment {
  id: string;
  paymentIntentId: string;
  grossCents: number;
  refundedCents: number;
  stripeFeeCents: number | null;
  currency: string;
  paymentStatus: string;
}

const CHARGED = new Set(['paid', 'refunded', 'disputed']);

/**
 * GR-26 ledger reconcile: every order of the project that reached Stripe
 * (it has a payment intent) is compared with its Stripe charge: captured
 * amount, currency, refunded amount (pending refunds included, as Stripe
 * counts them), the actual fee and the dispute flag. Late payments owed back
 * are included too: Stripe charged them even though they are not the
 * creator's sale. Read only; it never writes to the database or to Stripe.
 */
export async function reconcileProject(
  em: EntityManager,
  stripe: Pick<StripeGateway, 'retrieveChargeSummary'>,
  projectId: string,
): Promise<ReconcileReport> {
  const rows: DbPayment[] = await em.query(
    `SELECT o."id", o."stripe_payment_intent_id" AS "paymentIntentId", o."gross_cents" AS "grossCents",
            o."refunded_cents" AS "refundedCents", o."stripe_fee_cents" AS "stripeFeeCents",
            o."currency", o."payment_status" AS "paymentStatus"
       FROM "orders" o JOIN "roles" r ON r."id" = o."role_id"
      WHERE r."project_id" = $1 AND o."stripe_payment_intent_id" IS NOT NULL
      ORDER BY o."created_at", o."id"`,
    [projectId],
  );
  const differences: ReconcileDifference[] = [];
  const dbTotals = new Totals();
  const stripeTotals = new Totals();

  for (const o of rows) {
    const charged = CHARGED.has(o.paymentStatus);
    const db = {
      currency: o.currency.toLowerCase(),
      amount: charged ? o.grossCents : 0,
      refunded: o.refundedCents,
      fee: o.stripeFeeCents,
      disputed: o.paymentStatus === 'disputed',
    };
    let s: ChargeSummary;
    try {
      s = await stripe.retrieveChargeSummary(o.paymentIntentId);
    } catch (err) {
      differences.push({
        orderId: o.id,
        field: 'charge',
        db: 'payment intent',
        stripe: `not readable: ${(err as Error).message}`,
      });
      continue;
    }
    const st = {
      currency: s.currency.toLowerCase(),
      amount: s.amountCents,
      refunded: s.refundedCents,
      fee: s.feeCents,
      disputed: s.disputed,
    };
    for (const field of ['currency', 'amount', 'refunded', 'fee', 'disputed'] as const) {
      if (db[field] !== st[field]) {
        differences.push({ orderId: o.id, field, db: db[field], stripe: st[field] });
      }
    }
    dbTotals.add(db.currency, db.amount, db.refunded, db.fee ?? 0, db.disputed);
    stripeTotals.add(st.currency, st.amount, st.refunded, st.fee ?? 0, st.disputed);
  }
  return {
    projectId,
    orders: rows.length,
    db: dbTotals.list(),
    stripe: stripeTotals.list(),
    differences,
  };
}

class Totals {
  private readonly byCurrency = new Map<string, ReconcileTotals>();

  add(currency: string, charged: number, refunded: number, fee: number, disputed: boolean) {
    const t = this.byCurrency.get(currency) ?? {
      currency,
      orders: 0,
      chargedCents: 0,
      refundedCents: 0,
      feeCents: 0,
      disputedOrders: 0,
    };
    t.orders++;
    t.chargedCents += charged;
    t.refundedCents += refunded;
    t.feeCents += fee;
    if (disputed) t.disputedOrders++;
    this.byCurrency.set(currency, t);
  }

  list(): ReconcileTotals[] {
    return [...this.byCurrency.values()];
  }
}

/** Plain-text report for the script. */
export function formatReport(r: ReconcileReport): string {
  const lines = [`Project ${r.projectId}: ${r.orders} order(s) with a Stripe payment`];
  const currencies = new Set([...r.db, ...r.stripe].map((t) => t.currency));
  for (const c of currencies) {
    const d = r.db.find((t) => t.currency === c);
    const s = r.stripe.find((t) => t.currency === c);
    for (const k of ['chargedCents', 'refundedCents', 'feeCents', 'disputedOrders'] as const) {
      const dv = d?.[k] ?? 0;
      const sv = s?.[k] ?? 0;
      lines.push(`  ${c} ${k.padEnd(15)} db ${dv}  stripe ${sv}${dv === sv ? '' : '  <- differs'}`);
    }
  }
  if (!r.differences.length) {
    lines.push('0 differences');
  } else {
    lines.push(`${r.differences.length} difference(s):`);
    for (const d of r.differences) {
      lines.push(`  order ${d.orderId} ${d.field}: db ${String(d.db)}, stripe ${String(d.stripe)}`);
    }
  }
  return lines.join('\n');
}
