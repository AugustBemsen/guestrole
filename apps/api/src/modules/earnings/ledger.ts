/**
 * Creator earnings ledger (GR-26). Pure integer-cent math over orders; no
 * floats, no I/O. Every order lands in exactly one state, and for each one
 *
 *   net = gross − commission − fees − refunds − disputes
 *
 * so totals reconcile by construction. Orders that never took money (pending,
 * failed, expired) and late payments owed back (`needs_refund`, never the
 * creator's sale) are not in the ledger at all.
 */

export type LedgerState = 'earning' | 'refunding' | 'refunded' | 'disputed';
export type PayoutBucket = 'pending' | 'eligible' | 'paid' | 'held';

export interface LedgerOrderInput {
  grossCents: number;
  commissionCents: number;
  /** Actual Stripe fee from the balance transaction; null until read. */
  stripeFeeCents: number | null;
  refundedCents: number;
  currency: string;
  paymentStatus: string;
  payoutStatus: string;
  needsRefund: boolean;
  /** Status of the order's refund row (GR-24), if any. */
  refundStatus: string | null;
  /** The refund row's reason and amount. An admin's partial refund (GR-32) keeps the order earning. */
  refundReason?: string | null;
  refundAmountCents?: number | null;
}

export interface LedgerLine {
  state: LedgerState;
  /** Only for `earning` orders. */
  bucket: PayoutBucket | null;
  grossCents: number;
  commissionCents: number;
  feeCents: number;
  refundCents: number;
  disputeCents: number;
  netCents: number;
  /** The fee is not known yet; it counts as 0 until the webhook reads it. */
  feePending: boolean;
}

export interface LedgerTotals {
  currency: string;
  orders: number;
  grossCents: number;
  commissionCents: number;
  feeCents: number;
  refundCents: number;
  disputeCents: number;
  netCents: number;
  /** Net split by payout state: pending + eligible + paid + held = net. */
  pendingCents: number;
  eligibleCents: number;
  paidCents: number;
  heldCents: number;
  feesPending: number;
}

const CHARGED = new Set(['paid', 'refunded', 'disputed']);
const OPEN_REFUND = new Set(['pending', 'requested', 'succeeded']);

/** Whether an order belongs in the creator's ledger. */
export function inLedger(o: Pick<LedgerOrderInput, 'paymentStatus' | 'needsRefund'>): boolean {
  return CHARGED.has(o.paymentStatus) && !o.needsRefund;
}

export function ledgerLine(o: LedgerOrderInput): LedgerLine {
  const base = { grossCents: o.grossCents, feePending: false };
  if (o.paymentStatus === 'disputed') {
    // The disputed amount is held by Stripe; the creator earns nothing on it unless the dispute is won.
    return {
      ...base,
      state: 'disputed',
      bucket: null,
      commissionCents: 0,
      feeCents: 0,
      refundCents: o.refundedCents,
      disputeCents: o.grossCents - o.refundedCents,
      netCents: 0,
    };
  }
  const refunding = !!o.refundStatus && OPEN_REFUND.has(o.refundStatus);
  if (isPartialAdminRefund(o)) {
    // Goodwill from support (GR-32): the fan keeps the spot, the creator keeps the sale and the refunded part
    // comes out of their net. Counted from the request, so a payout never includes money on its way back.
    const feeCents = o.stripeFeeCents ?? 0;
    const refundCents = o.refundAmountCents!;
    return {
      ...base,
      state: 'earning',
      bucket: bucketOf(o.payoutStatus),
      commissionCents: o.commissionCents,
      feeCents,
      refundCents,
      disputeCents: 0,
      netCents: o.grossCents - o.commissionCents - feeCents - refundCents,
      feePending: o.stripeFeeCents === null,
    };
  }
  if (o.paymentStatus === 'refunded' || o.refundedCents > 0 || refunding) {
    // Other refunds are of the whole order (GR-24); the platform absorbs the Stripe fee and waives commission.
    const done = o.paymentStatus === 'refunded' || o.refundedCents >= o.grossCents;
    return {
      ...base,
      state: done ? 'refunded' : 'refunding',
      bucket: null,
      commissionCents: 0,
      feeCents: 0,
      refundCents: o.grossCents,
      disputeCents: 0,
      netCents: 0,
    };
  }
  const feeCents = o.stripeFeeCents ?? 0;
  return {
    ...base,
    state: 'earning',
    bucket: bucketOf(o.payoutStatus),
    commissionCents: o.commissionCents,
    feeCents,
    refundCents: 0,
    disputeCents: 0,
    netCents: o.grossCents - o.commissionCents - feeCents,
    feePending: o.stripeFeeCents === null,
  };
}

/** An admin refund of part of a still-paid order (a failed one is no refund at all). */
export function isPartialAdminRefund(o: LedgerOrderInput): boolean {
  return (
    o.paymentStatus === 'paid' &&
    o.refundReason === 'admin' &&
    !!o.refundStatus &&
    OPEN_REFUND.has(o.refundStatus) &&
    typeof o.refundAmountCents === 'number' &&
    o.refundAmountCents < o.grossCents
  );
}

function bucketOf(payoutStatus: string): PayoutBucket {
  return payoutStatus === 'eligible' || payoutStatus === 'paid' || payoutStatus === 'held'
    ? payoutStatus
    : 'pending';
}

/** Totals per currency, in first-seen order. */
export function ledgerTotals(lines: (LedgerLine & { currency: string })[]): LedgerTotals[] {
  const byCurrency = new Map<string, LedgerTotals>();
  for (const l of lines) {
    const t =
      byCurrency.get(l.currency) ??
      ({
        currency: l.currency,
        orders: 0,
        grossCents: 0,
        commissionCents: 0,
        feeCents: 0,
        refundCents: 0,
        disputeCents: 0,
        netCents: 0,
        pendingCents: 0,
        eligibleCents: 0,
        paidCents: 0,
        heldCents: 0,
        feesPending: 0,
      } satisfies LedgerTotals);
    t.orders++;
    t.grossCents += l.grossCents;
    t.commissionCents += l.commissionCents;
    t.feeCents += l.feeCents;
    t.refundCents += l.refundCents;
    t.disputeCents += l.disputeCents;
    t.netCents += l.netCents;
    if (l.bucket) t[`${l.bucket}Cents`] += l.netCents;
    if (l.feePending) t.feesPending++;
    byCurrency.set(l.currency, t);
  }
  return [...byCurrency.values()];
}
