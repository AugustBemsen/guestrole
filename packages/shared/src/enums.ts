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
  /** The project was cancelled (GR-24): the creator can no longer see it; the fan still can. */
  Revoked: 'revoked',
  Deleted: 'deleted',
  /** Verified by type, waiting for the malware scan (GR-39). Nobody can open it, not even the fan or an admin. */
  PendingScan: 'pending_scan',
  /** The scan found malware (GR-39): the file is gone from storage and the row is soft-deleted. */
  Infected: 'infected',
} as const;
export type MaterialAccessState = (typeof MaterialAccessState)[keyof typeof MaterialAccessState];

export const ReplacementRequestStatus = {
  Open: 'open',
  Fulfilled: 'fulfilled',
  Cancelled: 'cancelled',
  /** Not fulfilled within REPLACEMENT_TTL_DAYS; the original files stay (GR-21). */
  Expired: 'expired',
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
  /** Policy-gated template while its policy is not approved (GR-27): recorded, never sent. */
  Suppressed: 'suppressed',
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
  /** A cast update's private media, one per recipient (`/u/{token}`, GR-22). */
  UpdateMedia: 'update_media',
  /** Confirms a new login email (C11, GR-26); the subject is the user. */
  ChangeEmail: 'change_email',
} as const;
export type ActionTokenPurpose = (typeof ActionTokenPurpose)[keyof typeof ActionTokenPurpose];

/** A refund the platform owes (GR-24). One per order: refunds are always for the whole remaining amount. */
export const RefundStatus = {
  /** Waiting for the refund job to create it on Stripe (retried with backoff). */
  Pending: 'pending',
  /** Created on Stripe (X07 sent); waiting for charge.refunded. */
  Requested: 'requested',
  /** Confirmed by Stripe's charge.refunded webhook (X08 sent). */
  Succeeded: 'succeeded',
  /** Stripe refused it or it failed after every retry; needs an admin. */
  Failed: 'failed',
} as const;
export type RefundStatus = (typeof RefundStatus)[keyof typeof RefundStatus];

export const RefundReason = {
  ProjectCancelled: 'project_cancelled',
  /** Paid after the spot was gone or after casting closed (GR-15). */
  LatePayment: 'late_payment',
  /** An admin refunded the order, in full or in part (GR-32). */
  Admin: 'admin',
} as const;
export type RefundReason = (typeof RefundReason)[keyof typeof RefundReason];

/** A ZIP of a project's (or one role's) cast materials (GR-20). */
export const ExportStatus = {
  Pending: 'pending',
  Building: 'building',
  Ready: 'ready',
  Failed: 'failed',
  /** Older than EXPORT_RETENTION_SECONDS: the file is deleted. */
  Expired: 'expired',
} as const;
export type ExportStatus = (typeof ExportStatus)[keyof typeof ExportStatus];

/** A cast update (GR-22). Text-only updates go straight to `sending`. */
export const UpdateStatus = {
  /** Created with media; waiting for the upload to be confirmed. */
  AwaitingMedia: 'awaiting_media',
  /** Recipients fixed; the delivery job is emailing them. */
  Sending: 'sending',
  /** Every delivery ended (sent or failed for good). */
  Sent: 'sent',
} as const;
export type UpdateStatus = (typeof UpdateStatus)[keyof typeof UpdateStatus];

export const UpdateDeliveryStatus = {
  Pending: 'pending',
  Sent: 'sent',
  /** Retried UPDATE_DELIVERY_MAX_ATTEMPTS times without success; an admin alert was logged. */
  Failed: 'failed',
  /** The recipient was refunded or lost access before the email went out. */
  Skipped: 'skipped',
} as const;
export type UpdateDeliveryStatus = (typeof UpdateDeliveryStatus)[keyof typeof UpdateDeliveryStatus];

/** A payout to a creator recorded by an admin (manual until the P0 payout decision, GR-26). */
export const PayoutRecordStatus = {
  /** Recorded; the transfer is not confirmed yet. */
  Pending: 'pending',
  /** Transfer made: its orders are `paid`. */
  Paid: 'paid',
  Failed: 'failed',
} as const;
export type PayoutRecordStatus = (typeof PayoutRecordStatus)[keyof typeof PayoutRecordStatus];

/** Who a login belongs to (GR-32). Admins are seeded by `pnpm admin:create`, never self-serve. */
export const UserRole = {
  Creator: 'creator',
  Admin: 'admin',
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];
