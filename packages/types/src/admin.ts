/**
 * Admin console (GR-32). Every route but sign-in answers 404 to anyone who is not a signed-in admin. Views are
 * logged; every action takes a `reason` (5 to 1000 characters) and writes one audit row.
 */

export interface AdminIdentity {
  id: string;
  email: string;
}

/** `POST /admin/session`. The console relies on the httpOnly `gr_admin` cookie; `token` is for API tools. */
export interface AdminSession {
  admin: AdminIdentity;
  expiresAt: string;
  token: string;
}

export interface AdminLoginInput {
  email: string;
  password: string;
}

/** `GET /admin/search?q=`: exact matches only. */
export interface AdminSearchResult {
  creators: {
    id: string;
    displayName: string;
    slug: string | null;
    email: string;
    restricted: boolean;
  }[];
  projects: {
    id: string;
    title: string | null;
    shortId: string;
    status: string;
    creatorId: string;
  }[];
  orders: {
    id: string;
    ref: string;
    paymentStatus: string;
    isGift: boolean;
    project: string | null;
    role: string;
    grossCents: number;
    currency: string;
    createdAt: string;
  }[];
}

export interface AdminPayoutRecord {
  id: string;
  creatorId?: string;
  amountCents: number;
  currency: string;
  status: 'pending' | 'paid' | 'failed';
  stripeTransferId: string | null;
  orderIds: string[];
  createdAt: string;
  /** Made by the daily payout job (GR-40) rather than recorded by an admin. Only on creator detail. */
  automatic?: boolean;
  /** Transfer attempts that hit an error, and the last Stripe error (GR-40). */
  attempts?: number;
  lastError?: string | null;
}

export interface AdminCreatorDetail {
  id: string;
  displayName: string;
  slug: string | null;
  email: string;
  emailVerified: boolean;
  createdAt: string;
  restrictedAt: string | null;
  /** Automatic payouts paused by an admin (GR-40). */
  payoutsPausedAt: string | null;
  deletionRequestedAt: string | null;
  stripe: { accountId: string | null; ready: boolean; dashboardUrl: string | null };
  projects: {
    id: string;
    title: string | null;
    shortId: string;
    status: string;
    createdAt: string;
  }[];
  payouts: AdminPayoutRecord[];
}

export interface AdminProjectDetail {
  id: string;
  title: string | null;
  shortId: string;
  status: string;
  creatorId: string;
  closesAt: string | null;
  releaseEstimate: string | null;
  publishedAt: string | null;
  releasedAt: string | null;
  releaseUrl: string | null;
  cancelledAt: string | null;
  deletedAt: string | null;
  roles: {
    id: string;
    name: string;
    priceCents: number;
    currency: string;
    totalSpots: number;
    deleted: boolean;
    sold: number;
    reserved: number;
  }[];
  orders: {
    id: string;
    ref: string;
    paymentStatus: string;
    isGift: boolean;
    role: string;
    grossCents: number;
    currency: string;
    needsRefund: boolean;
    createdAt: string;
  }[];
}

export interface AdminOrderDetail {
  id: string;
  ref: string;
  createdAt: string;
  isGift: boolean;
  buyer: { name: string; email: string };
  role: string;
  project: { id: string; title: string | null; status: string | null };
  payment: {
    status: string;
    needsRefund: boolean;
    grossCents: number;
    commissionCents: number;
    stripeFeeCents: number | null;
    refundedCents: number;
    netCents: number | null;
    currency: string;
    stripePaymentIntentId: string | null;
    stripeChargeId: string | null;
    stripeUrl: string | null;
  };
  refund: {
    id: string;
    reason: string;
    status: string;
    amountCents: number;
    attempts: number;
    lastError: string | null;
    stripeRefundId: string | null;
  } | null;
  gift: {
    claimStatus: string;
    claimExpiresAt: string | null;
    claimedAt: string | null;
    tokenVersion: number;
    recipientName: string | null;
    recipientEmail: string | null;
    message: string | null;
  } | null;
  participant: {
    id: string;
    name: string | null;
    email: string | null;
    emailVerifiedAt: string | null;
    materialsStatus: string;
    consentRecorded: boolean;
    /** Slots and versions only: open files with the logged View materials action. */
    materials: { slot: string; version: number; accessState: string }[];
  } | null;
  fulfilment: {
    spotNumber: number | null;
    spotState: string | null;
    payoutStatus: string;
    eligibleAt: string | null;
  };
  emails: {
    template: string;
    status: string;
    attempts: number;
    lastError: string | null;
    key: string;
    createdAt: string;
    updatedAt: string;
  }[];
}

export interface AdminAuditEntry {
  id: string;
  adminUserId: string;
  adminEmail: string | null;
  action: string;
  targetType: 'creator' | 'project' | 'order' | 'participant' | 'admin' | 'search';
  targetId: string;
  reason: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface AdminAuditQuery {
  adminUserId?: string;
  targetType?: AdminAuditEntry['targetType'];
  targetId?: string;
  action?: string;
  /** `nextBefore` of the previous page. */
  before?: string;
}

export interface AdminAuditPage {
  entries: AdminAuditEntry[];
  nextBefore: string | null;
}

export interface AdminReason {
  reason: string;
}

export type AdminOrderAction =
  | { action: 'resend'; kind: 'cast_link' | 'gift_links' }
  | { action: 'reissue-link'; link: 'cast' | 'gift' }
  | { action: 'revoke-link'; link: 'cast' | 'gift_claim' }
  /** Leave out `amountCents` for a full refund. */
  | { action: 'refund'; amountCents?: number };

export interface AdminRecordPayoutInput extends AdminReason {
  orderIds: string[];
  stripeTransferId?: string;
}

export interface AdminMaterialsView {
  participantId: string;
  files: {
    id: string;
    slot: string;
    version: number;
    mime: string;
    accessState: string;
    /** Valid 5 minutes. Null while the file waits for its malware scan (GR-39). */
    url: string | null;
  }[];
}

/** Result of retrying a failed payout (GR-40): the payout job's run for that creator. */
export interface AdminPayoutRetryResult {
  retried: true;
  created: number;
  paid: number;
  failed: number;
  retrying: number;
}
