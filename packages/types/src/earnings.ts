/** C10 Earnings (GR-26). Integer minor units plus a currency; never fan names or emails. */

/** Ledger totals in one currency. net = gross − commission − fees − refunds − disputes. */
export interface LedgerTotals {
  currency: string;
  orders: number;
  grossCents: number;
  /** 10% of earning orders; waived on refunded and disputed ones. */
  commissionCents: number;
  /** Actual Stripe fees from balance transactions. */
  feeCents: number;
  refundCents: number;
  disputeCents: number;
  netCents: number;
  /** pending + eligible + paid + held = net. */
  pendingCents: number;
  eligibleCents: number;
  paidCents: number;
  heldCents: number;
  /** Orders whose fee Stripe has not settled yet (counted as 0 for now). */
  feesPending: number;
}

export type LedgerState = 'earning' | 'refunding' | 'refunded' | 'disputed';
export type PayoutBucket = 'pending' | 'eligible' | 'paid' | 'held';

/** `GET /creators/me/earnings`. */
export interface CreatorEarnings {
  /** One entry per currency. */
  totals: LedgerTotals[];
  projects: {
    projectId: string;
    title: string | null;
    status: string;
    totals: LedgerTotals[];
  }[];
  /**
   * automatic: GuestRole pays eligible earnings to the creator's Stripe account daily after the review window
   * (GR-40); manual: an admin does. Either way, show no withdraw button.
   */
  payoutMode: 'manual' | 'automatic';
  payouts: {
    id: string;
    amountCents: number;
    currency: string;
    status: 'pending' | 'paid' | 'failed';
    /** Number of orders the payout covers. */
    orders: number;
    createdAt: string;
  }[];
}

/** One row of the C10 per-order table. */
export interface EarningsOrderRow {
  orderId: string;
  /** Short reference shown to fans and support. */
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
  state: LedgerState;
  /** Payout state of an earning order; null for refunded and disputed ones. */
  payout: PayoutBucket | null;
  feePending: boolean;
  /** When the earnings become eligible (release + review window). */
  eligibleAt: string | null;
}

/** `GET /creators/me/earnings/orders?projectId=&limit=&offset=` (limit 1–200, default 50). Newest first. */
export interface EarningsOrdersQuery {
  projectId?: string;
  limit?: number;
  offset?: number;
}

export interface EarningsOrdersPage {
  items: EarningsOrderRow[];
  total: number;
}
