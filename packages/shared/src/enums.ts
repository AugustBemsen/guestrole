/**
 * Domain enums shared by the API (TypeORM enum columns) and the web app.
 * Values are the strings stored in Postgres, so never rename one without a
 * migration.
 */

export const ProjectStatus = {
  Draft: 'draft',
  CastingOpen: 'casting_open',
  InProduction: 'in_production',
  Released: 'released',
  Cancelled: 'cancelled',
} as const;
export type ProjectStatus = (typeof ProjectStatus)[keyof typeof ProjectStatus];

/** Draft, Casting Open and In Production count as "active": one per creator. */
export const ACTIVE_PROJECT_STATUSES: readonly ProjectStatus[] = [
  ProjectStatus.Draft,
  ProjectStatus.CastingOpen,
  ProjectStatus.InProduction,
];

export const SpotState = {
  Available: 'available',
  Reserved: 'reserved',
  Sold: 'sold',
} as const;
export type SpotState = (typeof SpotState)[keyof typeof SpotState];

export const PaymentStatus = {
  Pending: 'pending',
  Paid: 'paid',
  Failed: 'failed',
  Expired: 'expired',
  Refunded: 'refunded',
  Disputed: 'disputed',
} as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export const PayoutStatus = {
  Pending: 'pending',
  Eligible: 'eligible',
  Paid: 'paid',
  Held: 'held',
} as const;
export type PayoutStatus = (typeof PayoutStatus)[keyof typeof PayoutStatus];

export const MaterialsStatus = {
  Incomplete: 'incomplete',
  Submitted: 'submitted',
  ReplacementRequested: 'replacement_requested',
} as const;
export type MaterialsStatus = (typeof MaterialsStatus)[keyof typeof MaterialsStatus];

export const GiftClaimStatus = {
  Unclaimed: 'unclaimed',
  Claimed: 'claimed',
  Expired: 'expired',
  Declined: 'declined',
  Revoked: 'revoked',
} as const;
export type GiftClaimStatus = (typeof GiftClaimStatus)[keyof typeof GiftClaimStatus];

export const MaterialAccessState = {
  PendingPayment: 'pending_payment',
  Available: 'available',
  Superseded: 'superseded',
  Deleted: 'deleted',
} as const;
export type MaterialAccessState = (typeof MaterialAccessState)[keyof typeof MaterialAccessState];

export const ReplacementRequestStatus = {
  Open: 'open',
  Fulfilled: 'fulfilled',
  Cancelled: 'cancelled',
} as const;
export type ReplacementRequestStatus =
  (typeof ReplacementRequestStatus)[keyof typeof ReplacementRequestStatus];

export const EmailStatus = {
  Queued: 'queued',
  Sent: 'sent',
  Failed: 'failed',
  Delivered: 'delivered',
  Bounced: 'bounced',
  Complained: 'complained',
} as const;
export type EmailStatus = (typeof EmailStatus)[keyof typeof EmailStatus];

export const ActionTokenPurpose = {
  VerifyEmail: 'verify_email',
  ResetPassword: 'reset_password',
  RefreshSession: 'refresh_session',
  OrderView: 'order_view',
  ParticipantDraft: 'participant_draft',
  GiftClaim: 'gift_claim',
  Replacement: 'replacement',
  /** The fan's secure casting page link (/cast/{token}, GR-53). */
  ParticipantAccess: 'participant_access',
} as const;
export type ActionTokenPurpose = (typeof ActionTokenPurpose)[keyof typeof ActionTokenPurpose];
