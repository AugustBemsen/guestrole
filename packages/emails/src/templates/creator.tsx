import { ActionLayout, P, TransactionalLayout } from '../layouts/base.js';
import { formatMoney } from '../format.js';

// Creator and account emails (Email Reference, section 05). Security and
// financial emails stay plain and direct.

export interface VerifyEmailData {
  verifyUrl: string;
}
/** C-E01 */
export function VerifyEmail({ verifyUrl }: VerifyEmailData) {
  return (
    <ActionLayout
      preview="Confirm your email to activate your creator account."
      heading="Verify your email"
      action={{ label: 'Verify email', url: verifyUrl }}
    >
      <P>Confirm your email to activate your creator account.</P>
      <P>This link expires in 24 hours.</P>
    </ActionLayout>
  );
}

export interface ResetPasswordData {
  resetUrl: string;
}
/** C-E02 */
export function ResetPassword({ resetUrl }: ResetPasswordData) {
  return (
    <ActionLayout
      preview="Use this secure link to reset your password."
      heading="Reset your password"
      action={{ label: 'Reset password', url: resetUrl }}
    >
      <P>Use this secure link to reset your password. It expires in 1 hour.</P>
      <P>If you did not request it, ignore this email.</P>
    </ActionLayout>
  );
}

export interface AccountChangedData {
  changed: 'email' | 'password';
  supportEmail: string;
}
/** C-E03 */
export function AccountChanged({ changed, supportEmail }: AccountChangedData) {
  return (
    <TransactionalLayout
      preview={`Your ${changed} has been changed.`}
      heading="Account details changed"
    >
      <P>Your {changed} has been changed.</P>
      <P>If this was not you, contact support immediately at {supportEmail}.</P>
    </TransactionalLayout>
  );
}

export interface WelcomeData {
  homeUrl: string;
}
/** C-E04 */
export function Welcome({ homeUrl }: WelcomeData) {
  return (
    <ActionLayout
      preview="Your creator profile is ready."
      heading="Welcome to GuestRole"
      action={{ label: 'Go to Home', url: homeUrl }}
    >
      <P>Your creator profile is ready. Create a project and start casting.</P>
    </ActionLayout>
  );
}

export interface StripeActionRequiredData {
  manageUrl: string;
}
/** C-E05 */
export function StripeActionRequired({ manageUrl }: StripeActionRequiredData) {
  return (
    <ActionLayout
      preview="Complete your payment account steps."
      heading="Stripe setup: action required"
      action={{ label: 'Manage Stripe', url: manageUrl }}
    >
      <P>
        Complete the required payment account steps to publish casting or receive eligible payouts.
      </P>
    </ActionLayout>
  );
}

export type CastingUpdateData =
  | { kind: 'live'; project: string; castingUrl: string; projectUrl: string; artworkUrl?: string }
  | {
      kind: 'sold';
      project: string;
      role: string;
      amountCents: number;
      currency: string;
      projectUrl: string;
      artworkUrl?: string;
    };
/** C-E06: casting is live, or a spot in a role has sold. */
export function CastingUpdate(data: CastingUpdateData) {
  const brand = { artworkUrl: data.artworkUrl };
  if (data.kind === 'live') {
    return (
      <ActionLayout
        preview={`${data.project} is live.`}
        heading="Casting is live"
        brand={brand}
        action={{ label: 'View project', url: data.projectUrl }}
      >
        <P>{data.project} is live. Share your casting link:</P>
        <P>{data.castingUrl}</P>
      </ActionLayout>
    );
  }
  const amount = formatMoney(data.amountCents, data.currency);
  return (
    <ActionLayout
      preview={`A spot in ${data.role} has sold.`}
      heading="A role has sold"
      brand={brand}
      action={{ label: 'View project', url: data.projectUrl }}
    >
      <P>
        A spot in {data.role} has sold for {amount}.
      </P>
    </ActionLayout>
  );
}

export interface MaterialsUpdatedData {
  project: string;
  role: string;
  /** Slots the cast member added or replaced, for example `photo_selfie`. */
  slots: string[];
  projectUrl: string;
}
/** C-E07: a cast member added or replaced photos (at most one per cast member per hour). */
export function MaterialsUpdated({ project, role, slots, projectUrl }: MaterialsUpdatedData) {
  return (
    <ActionLayout
      preview={`A cast member updated their materials for ${role}.`}
      heading="A cast member updated their materials"
      action={{ label: 'View cast materials', url: projectUrl }}
    >
      <P>
        A cast member in {role} ({project}) added or replaced: {slots.join(', ')}. The newest
        version is flagged as new in Studio.
      </P>
    </ActionLayout>
  );
}

export interface CastingClosedData {
  kind?: 'closed';
  project: string;
  spotsSold: number;
  totalSpots: number;
  /** Paid cast members whose materials are incomplete or need a replacement. */
  incompleteMaterials: number;
  /** Paid gifts not claimed yet. */
  unclaimedGifts: number;
  projectUrl: string;
  artworkUrl?: string;
}
export interface CastingClosingData {
  kind: 'closing';
  project: string;
  /** Formatted closing time, e.g. "Fri 18 Dec, 18:00 UTC". */
  closesAt: string;
  spotsSold: number;
  totalSpots: number;
  projectUrl: string;
  artworkUrl?: string;
}

/** C-E08: casting closes in 24 hours, or has finished. */
export function CastingClosedOrClosing(data: CastingClosedData | CastingClosingData) {
  if ('kind' in data && data.kind === 'closing') {
    return (
      <ActionLayout
        preview={`Casting for ${data.project} is closing on ${data.closesAt}.`}
        heading="Casting closes soon"
        brand={{ artworkUrl: data.artworkUrl }}
        action={{ label: 'View project', url: data.projectUrl }}
      >
        <P>
          Casting for {data.project} is closing on {data.closesAt}, with {data.spotsSold} of{' '}
          {data.totalSpots} spots sold so far. A last share of your casting link can help fill the
          rest.
        </P>
      </ActionLayout>
    );
  }
  return CastingClosed(data as CastingClosedData);
}

/** C-E08: casting has finished (GR-23), with what is still outstanding. */
export function CastingClosed(data: CastingClosedData) {
  const outstanding: string[] = [];
  if (data.incompleteMaterials) {
    outstanding.push(
      `${data.incompleteMaterials} cast member${data.incompleteMaterials === 1 ? '' : 's'} still owe materials`,
    );
  }
  if (data.unclaimedGifts) {
    outstanding.push(
      `${data.unclaimedGifts} gift${data.unclaimedGifts === 1 ? ' is' : 's are'} not claimed yet`,
    );
  }
  return (
    <ActionLayout
      preview={`Casting for ${data.project} has finished.`}
      heading="Casting has finished"
      brand={{ artworkUrl: data.artworkUrl }}
      action={{ label: 'View project', url: data.projectUrl }}
    >
      <P>
        Casting for {data.project} has finished with {data.spotsSold} of {data.totalSpots} spots
        sold. Your project is now in production.
      </P>
      {outstanding.length ? <P>Still outstanding: {outstanding.join('; ')}.</P> : null}
    </ActionLayout>
  );
}

export interface ProjectCancelledCreatorData {
  project: string;
  /** Paid orders being refunded. */
  refunds: number;
  /** Total refunded per currency, in minor units. */
  refundTotals: { currency: string; amountCents: number }[];
  earningsUrl: string;
}
/** C-E12: the project was cancelled (GR-24), with what is being refunded. */
export function ProjectCancelledCreator(data: ProjectCancelledCreatorData) {
  const totals = data.refundTotals.map((t) => formatMoney(t.amountCents, t.currency)).join(' and ');
  return (
    <ActionLayout
      preview={`${data.project} was cancelled.`}
      heading="Your project was cancelled"
      action={{ label: 'View earnings', url: data.earningsUrl }}
    >
      <P>
        {data.project} was cancelled.{' '}
        {data.refunds
          ? `${data.refunds} paid order${data.refunds === 1 ? ' is' : 's are'} being refunded (${totals}); each fan is told when their refund starts and when it is confirmed.`
          : 'No orders needed a refund.'}
      </P>
      <P>
        Your cast’s materials are no longer available to you. You can start a new project at any
        time.
      </P>
    </ActionLayout>
  );
}

export interface ProjectReleasedCreatorData {
  project: string;
  /** Cast members emailed the release (P09). */
  castNotified: number;
  /** Days until earnings become eligible for payout. */
  reviewWindowDays: number;
  projectUrl: string;
}
/** C-E10: release confirmed. */
export function ProjectReleasedCreator(data: ProjectReleasedCreatorData) {
  return (
    <ActionLayout
      preview={`${data.project} has been released.`}
      heading="Your project is released"
      action={{ label: 'View project', url: data.projectUrl }}
    >
      <P>
        {data.project} has been released.{' '}
        {data.castNotified
          ? `We emailed the link to ${data.castNotified} cast member${data.castNotified === 1 ? '' : 's'}.`
          : 'There was no cast to email.'}
      </P>
      <P>
        Your earnings become eligible for payout {data.reviewWindowDays} days after release. You can
        start a new project at any time.
      </P>
    </ActionLayout>
  );
}

export interface ReleaseEstimateConfirmedData {
  project: string;
  oldEstimate: string | null;
  newEstimate: string;
  /** The reason the creator gave; it went to the cast too. */
  note: string;
  projectUrl: string;
}
/** C-E14: the creator changed a live project's release estimate; the cast got P07 (Nai, 11 Dec). */
export function ReleaseEstimateConfirmed(data: ReleaseEstimateConfirmedData) {
  return (
    <ActionLayout
      preview={`The release estimate of ${data.project} is now ${data.newEstimate}.`}
      heading="Release estimate updated"
      action={{ label: 'View project', url: data.projectUrl }}
    >
      <P>
        {data.oldEstimate
          ? `You changed the release estimate of ${data.project} from ${data.oldEstimate} to ${data.newEstimate}.`
          : `You set the release estimate of ${data.project} to ${data.newEstimate}.`}{' '}
        We are emailing your cast with the reason you gave:
      </P>
      <P>{data.note}</P>
      <P>
        A new estimate does not change the release month your cast bought with, or any refund rights
        tied to it.
      </P>
    </ActionLayout>
  );
}

export interface EarningsUpdateData {
  /** Net amounts that became eligible or were paid since the last notice, per currency. */
  lines: { status: 'eligible' | 'paid'; currency: string; amountCents: number; orders: number }[];
  earningsUrl: string;
}
/** C-E13: earnings changed state (batched daily). Amounts follow verified payment status. */
export function EarningsUpdate({ lines, earningsUrl }: EarningsUpdateData) {
  return (
    <ActionLayout
      preview="An update on your GuestRole earnings."
      heading="Your earnings were updated"
      action={{ label: 'View earnings', url: earningsUrl }}
    >
      {lines.map((l) => (
        <P key={`${l.status}-${l.currency}`}>
          {formatMoney(l.amountCents, l.currency)} from {l.orders} order{l.orders === 1 ? '' : 's'}{' '}
          {l.status === 'paid' ? 'has been paid out' : 'is now eligible for payout'}, according to
          verified payment status.
        </P>
      ))}
      <P>Payouts are made by the GuestRole team; there is nothing you need to do.</P>
    </ActionLayout>
  );
}

export interface AccountDeletionRequestData {
  creatorId: string;
  displayName: string;
  accountEmail: string;
  requestedAt: string;
}
/** A-DEL: internal, to support. A creator asked to delete their account (C11, Q11 default). */
export function AccountDeletionRequest(d: AccountDeletionRequestData) {
  return (
    <TransactionalLayout
      preview={`Account deletion request from ${d.displayName}.`}
      heading="Account deletion request"
    >
      <P>
        Creator {d.displayName} ({d.creatorId}, {d.accountEmail}) asked to delete their account on{' '}
        {d.requestedAt}. The checks passed: no live project, no refunds in progress and no open
        disputes.
      </P>
      <P>Confirm with the creator, settle any remaining payouts, then delete the account.</P>
    </TransactionalLayout>
  );
}

export interface ProductionReminderData {
  project: string;
  /** Whole days in production so far. */
  daysInProduction: number;
  /** Formatted current release estimate, if any. */
  releaseEstimate: string | null;
  updatesUrl: string;
  artworkUrl?: string;
}
/** C-E09: every 30 days in production without a cast update (default). */
export function ProductionReminder(d: ProductionReminderData) {
  return (
    <ActionLayout
      preview={`${d.project} is due for an update or release.`}
      heading="Keep your cast informed"
      brand={{ artworkUrl: d.artworkUrl }}
      action={{ label: 'Send Cast Update', url: d.updatesUrl }}
    >
      <P>
        {d.project} has been in production for {d.daysInProduction} days and is due for an update or
        release.
        {d.releaseEstimate ? ` The current release estimate is ${d.releaseEstimate}.` : ''}
      </P>
      <P>A short Cast Update keeps your cast excited for their moment on screen.</P>
    </ActionLayout>
  );
}

export type AdminAlertKind =
  | 'webhook_failed'
  | 'email_failed'
  | 'outbox_failed'
  | 'refund_failed'
  | 'dispute_opened'
  | 'late_payment'
  | 'mystery_leak'
  | 'server_error'
  | 'fee_read_failed'
  | 'malware_found'
  | 'scan_failed'
  | 'payout_failed'
  | 'transfer_reversed'
  | 'refund_after_payout'
  | 'dispute_after_payout';

export interface AdminAlertData {
  kind: AdminAlertKind;
  /** The record it is about: an event, order or email event id. Never personal data. */
  ref: string;
  /** Short technical detail (error message, template id). No emails, names or URLs with tokens. */
  detail: string;
  occurredAt: string;
}

const ALERT_TITLES: Record<AdminAlertKind, string> = {
  webhook_failed: 'A Stripe webhook failed',
  email_failed: 'An email could not be delivered',
  outbox_failed: 'An outbox event keeps failing',
  refund_failed: 'A refund failed',
  dispute_opened: 'A dispute was opened',
  late_payment: 'A late payment needs a refund',
  mystery_leak: 'A mystery gift email was blocked',
  server_error: 'The API answered a server error',
  fee_read_failed: 'Stripe fees could not be read for an order',
  malware_found: 'The malware scan rejected an upload',
  scan_failed: 'Uploads cannot be scanned for malware',
  payout_failed: 'A creator payout failed',
  transfer_reversed: 'A creator transfer was reversed',
  refund_after_payout: 'An order was refunded after its creator was paid',
  dispute_after_payout: 'A dispute was opened after the creator was paid',
};

export const adminAlertTitle = (kind: AdminAlertKind) => ALERT_TITLES[kind];

/** A-ALERT: internal, to the admin alert inbox (GR-27). IDs only. */
export function AdminAlert(d: AdminAlertData) {
  return (
    <TransactionalLayout preview={ALERT_TITLES[d.kind]} heading={ALERT_TITLES[d.kind]}>
      <P>
        Kind: {d.kind}. Reference: {d.ref}. At: {d.occurredAt}.
      </P>
      <P>Detail: {d.detail}</P>
      <P>Check the API logs for this reference. One alert is sent per incident.</P>
    </TransactionalLayout>
  );
}
