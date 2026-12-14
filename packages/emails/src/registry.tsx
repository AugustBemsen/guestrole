import { render } from '@react-email/components';
import type { ReactElement } from 'react';
import { type EmailEnvironment, EmailEnvironmentContext } from './layouts/base.js';
import {
  AccountChanged,
  type AccountChangedData,
  AdminAlert,
  type AdminAlertData,
  adminAlertTitle,
  CastingClosedOrClosing,
  type CastingClosedData,
  type CastingClosingData,
  ProductionReminder,
  type ProductionReminderData,
  CastingUpdate,
  type CastingUpdateData,
  MaterialsUpdated,
  type MaterialsUpdatedData,
  ProjectCancelledCreator,
  ProjectReleasedCreator,
  ReleaseEstimateConfirmed,
  type ReleaseEstimateConfirmedData,
  type ProjectReleasedCreatorData,
  EarningsUpdate,
  type EarningsUpdateData,
  AccountDeletionRequest,
  type AccountDeletionRequestData,
  type ProjectCancelledCreatorData,
  ResetPassword,
  type ResetPasswordData,
  StripeActionRequired,
  type StripeActionRequiredData,
  VerifyEmail,
  type VerifyEmailData,
  Welcome,
  type WelcomeData,
} from './templates/creator.js';
import {
  AppearanceReview,
  CastConfirmed,
  type CastConfirmedData,
  DelayOptions,
  FileRejected,
  type FileRejectedData,
  GiftExpired,
  GiftReady,
  type GiftReadyData,
  GiftClaimed,
  type GiftClaimedData,
  GiftVerifyEmail,
  type GiftVerifyEmailData,
  GiftReadyForCast,
  type GiftReadyForCastData,
  GiftLinkReissued,
  type GiftLinkReissuedData,
  GiftWaiting,
  IssueReceived,
  IssueResolved,
  type PolicyNoticeData,
  ProductionDelay,
  RefundIssue,
  type RefundIssueData,
  ReleaseEstimateChanged,
  type ReleaseEstimateChangedData,
  CastLink,
  type CastLinkData,
  CastReleased,
  type CastReleasedData,
  CastUpdate,
  type CastUpdateData,
  ConfirmingPayment,
  type ConfirmingPaymentData,
  GiftProjectCancelled,
  type GiftProjectCancelledData,
  GiftReleased,
  type GiftReleasedData,
  InProduction,
  type InProductionData,
  PaymentNotCompleted,
  type PaymentNotCompletedData,
  PersonalUpdate,
  ProjectCancelled,
  type ProjectCancelledData,
  RefundConfirmed,
  type RefundConfirmedData,
  RefundInitiated,
  type RefundInitiatedData,
  ReplacementReceived,
  type ReplacementReceivedData,
  ReplacementReminder,
  type ReplacementReminderData,
  ReplacementRequested,
  type ReplacementRequestedData,
} from './templates/fan.js';

/** Template id (from the Email Reference) to its data shape. */
export interface EmailTemplateData {
  'C-E01': VerifyEmailData;
  'C-E02': ResetPasswordData;
  'C-E03': AccountChangedData;
  'C-E04': WelcomeData;
  'C-E05': StripeActionRequiredData;
  'C-E06': CastingUpdateData;
  'C-E07': MaterialsUpdatedData;
  'C-E08': CastingClosedData | CastingClosingData;
  'C-E09': ProductionReminderData;
  'C-E10': ProjectReleasedCreatorData;
  'C-E12': ProjectCancelledCreatorData;
  'C-E13': EarningsUpdateData;
  'C-E14': ReleaseEstimateConfirmedData;
  'A-DEL': AccountDeletionRequestData;
  'A-ALERT': AdminAlertData;
  F01: CastConfirmedData;
  F02: ConfirmingPaymentData;
  F03: PaymentNotCompletedData;
  X05: ProjectCancelledData;
  X06: GiftProjectCancelledData;
  X07: RefundInitiatedData;
  X08: RefundConfirmedData;
  X09: RefundIssueData;
  F04: CastLinkData;
  F08: FileRejectedData;
  P01: ReplacementRequestedData;
  P02: ReplacementReminderData;
  P03: ReplacementReceivedData;
  P04: InProductionData;
  P05: CastUpdateData;
  P06: CastUpdateData;
  P07: ReleaseEstimateChangedData;
  P08: PolicyNoticeData;
  P09: CastReleasedData;
  P10: GiftReleasedData;
  X01: PolicyNoticeData;
  X02: PolicyNoticeData;
  X03: PolicyNoticeData;
  X04: PolicyNoticeData;
  G01: GiftReadyData;
  G02: GiftClaimedData;
  G03: PolicyNoticeData;
  G05: PolicyNoticeData;
  G06: GiftVerifyEmailData;
  G07: GiftReadyForCastData;
  G10: GiftLinkReissuedData;
}
export type EmailTemplateId = keyof EmailTemplateData;

interface TemplateDef<D> {
  /** Bump when the copy changes; stored on email_events for audits. */
  version: number;
  subject: (data: D) => string;
  component: (data: D) => ReactElement;
}

const templates: { [K in EmailTemplateId]: TemplateDef<EmailTemplateData[K]> } = {
  'C-E01': { version: 1, subject: () => 'Verify your email', component: VerifyEmail },
  'C-E02': { version: 1, subject: () => 'Reset your password', component: ResetPassword },
  'C-E03': { version: 1, subject: () => 'Your account details changed', component: AccountChanged },
  'C-E04': { version: 1, subject: () => 'Welcome to GuestRole', component: Welcome },
  'C-E05': {
    version: 1,
    subject: () => 'Stripe setup: action required',
    component: StripeActionRequired,
  },
  'C-E06': {
    version: 1,
    subject: (d) => (d.kind === 'live' ? `${d.project} is live` : `A spot in ${d.role} has sold`),
    component: CastingUpdate,
  },
  'C-E07': {
    version: 1,
    subject: (d) => `New materials for ${d.role}`,
    component: MaterialsUpdated,
  },
  'C-E08': {
    version: 2,
    subject: (d) =>
      'kind' in d && d.kind === 'closing'
        ? `Casting for ${d.project} closes soon`
        : `Casting for ${d.project} has finished`,
    component: CastingClosedOrClosing,
  },
  'C-E09': {
    version: 1,
    subject: (d) => `${d.project} is due for a Cast Update`,
    component: ProductionReminder,
  },
  F01: { version: 2, subject: () => 'You’re officially in the cast!', component: CastConfirmed },
  F02: { version: 1, subject: () => 'We’re confirming your payment', component: ConfirmingPayment },
  F03: {
    version: 1,
    subject: () => 'Your payment wasn’t completed',
    component: PaymentNotCompleted,
  },
  'C-E10': {
    version: 1,
    subject: (d) => `${d.project} has been released`,
    component: ProjectReleasedCreator,
  },
  'C-E13': { version: 1, subject: () => 'Your earnings were updated', component: EarningsUpdate },
  'C-E14': {
    version: 1,
    subject: (d) => `Release estimate updated for ${d.project}`,
    component: ReleaseEstimateConfirmed,
  },
  'A-ALERT': {
    version: 1,
    subject: (d) => `[GuestRole alert] ${adminAlertTitle(d.kind)}: ${d.ref}`,
    component: AdminAlert,
  },
  'A-DEL': {
    version: 1,
    subject: (d) => `Account deletion request: ${d.displayName}`,
    component: AccountDeletionRequest,
  },
  'C-E12': {
    version: 1,
    subject: (d) => `${d.project} was cancelled`,
    component: ProjectCancelledCreator,
  },
  X05: {
    version: 2,
    subject: (d) => `${d.project} has been cancelled`,
    component: ProjectCancelled,
  },
  X06: {
    version: 1,
    subject: () => 'An update on your gift purchase',
    component: GiftProjectCancelled,
  },
  X07: { version: 2, subject: () => 'Your refund has been initiated', component: RefundInitiated },
  X08: { version: 2, subject: () => 'Your refund has been processed', component: RefundConfirmed },
  X09: { version: 1, subject: () => 'An update about your refund', component: RefundIssue },
  F04: { version: 2, subject: () => 'Your secure casting link', component: CastLink },
  F08: { version: 1, subject: () => 'Please upload that file again', component: FileRejected },
  P01: {
    version: 1,
    subject: () => 'New casting materials requested',
    component: ReplacementRequested,
  },
  P02: {
    version: 1,
    subject: () => 'A reminder about your casting materials',
    component: ReplacementReminder,
  },
  P03: {
    version: 2,
    subject: () => 'Replacement materials received',
    component: ReplacementReceived,
  },
  P04: { version: 1, subject: () => 'We’re in production!', component: InProduction },
  P05: {
    version: 1,
    subject: (d) => `A private Cast Update from ${d.creator}`,
    component: CastUpdate,
  },
  P06: {
    version: 1,
    subject: (d) => `A personal update from ${d.creator}`,
    component: PersonalUpdate,
  },
  P09: { version: 1, subject: () => 'Your moment on screen is here!', component: CastReleased },
  P10: { version: 1, subject: () => 'Their mystery appearance is ready', component: GiftReleased },
  P07: {
    version: 1,
    subject: (d) => `A new release estimate for ${d.project}`,
    component: ReleaseEstimateChanged,
  },
  // Policy-gated (GR-18): EmailService suppresses these unless EMAIL_POLICY_GATED_ENABLED.
  P08: {
    version: 1,
    subject: (d) => `An update on the delay to ${d.project}`,
    component: ProductionDelay,
  },
  X01: {
    version: 1,
    subject: () => 'Your options following a project delay',
    component: DelayOptions,
  },
  X02: { version: 1, subject: () => 'How was your appearance?', component: AppearanceReview },
  X03: {
    version: 1,
    subject: () => 'Your casting issue has been received',
    component: IssueReceived,
  },
  X04: { version: 1, subject: () => 'Resolution of your casting issue', component: IssueResolved },
  G01: { version: 1, subject: () => 'Your mystery gift is ready', component: GiftReady },
  G02: { version: 1, subject: () => 'Your gift has been claimed', component: GiftClaimed },
  G03: { version: 1, subject: () => 'Your mystery gift is waiting', component: GiftWaiting },
  G05: { version: 1, subject: () => 'Your gift link has expired', component: GiftExpired },
  G06: { version: 1, subject: () => 'Verify your email', component: GiftVerifyEmail },
  G07: { version: 1, subject: () => 'Your moment on screen awaits', component: GiftReadyForCast },
  G10: { version: 1, subject: () => 'Your replacement gift link', component: GiftLinkReissued },
};

export const EMAIL_TEMPLATE_IDS = Object.keys(templates) as EmailTemplateId[];

/** Emails to fans, gift buyers and recipients (F, G, P, X). They never mention accounts or logging in. */
export const FAN_TEMPLATE_IDS = EMAIL_TEMPLATE_IDS.filter((id) => /^[FGPX]\d/.test(id));

/**
 * Templates a mystery gift recipient can receive (GR-31). None takes a role name: F04 takes `role: null` for a
 * recipient, the rest have no role field at all. The API also checks every email to a recipient for the role name
 * before sending (EmailService, `recipientParticipantId`).
 */
export const RECIPIENT_TEMPLATE_IDS = [
  'F04',
  'F08',
  'G06',
  'G07',
  'P01',
  'P02',
  'P03',
  'P04',
  'P05',
  'P06',
  'P07',
  'P09',
  'X05',
] as const satisfies readonly EmailTemplateId[];
export type RecipientTemplateId = (typeof RECIPIENT_TEMPLATE_IDS)[number];

/** Compile-time guard: adding `role: string` to a recipient template's data breaks the build. */
type TakesRoleName<K extends EmailTemplateId> = K extends EmailTemplateId
  ? EmailTemplateData[K] extends { role: string }
    ? K
    : never
  : never;
type RecipientTemplatesTakingRoleName = TakesRoleName<RecipientTemplateId>;
const recipientTemplatesTakeNoRoleName: [RecipientTemplatesTakingRoleName] extends [never]
  ? true
  : RecipientTemplatesTakingRoleName = true;
void recipientTemplatesTakeNoRoleName;

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  version: number;
}

export async function renderEmail<K extends EmailTemplateId>(
  id: K,
  data: EmailTemplateData[K],
  environment: EmailEnvironment = {},
): Promise<RenderedEmail> {
  const def = templates[id] as TemplateDef<EmailTemplateData[K]>;
  const element = (
    <EmailEnvironmentContext.Provider value={environment}>
      {def.component(data)}
    </EmailEnvironmentContext.Provider>
  );
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { subject: def.subject(data), html, text, version: def.version };
}
