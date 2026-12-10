import { render } from '@react-email/components';
import type { ReactElement } from 'react';
import {
  AccountChanged,
  type AccountChangedData,
  CastingClosed,
  type CastingClosedData,
  CastingUpdate,
  type CastingUpdateData,
  MaterialsUpdated,
  type MaterialsUpdatedData,
  ProjectCancelledCreator,
  ProjectReleasedCreator,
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
  CastConfirmed,
  type CastConfirmedData,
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
  'C-E08': CastingClosedData;
  'C-E10': ProjectReleasedCreatorData;
  'C-E12': ProjectCancelledCreatorData;
  'C-E13': EarningsUpdateData;
  'A-DEL': AccountDeletionRequestData;
  F01: CastConfirmedData;
  F02: ConfirmingPaymentData;
  F03: PaymentNotCompletedData;
  X05: ProjectCancelledData;
  X06: GiftProjectCancelledData;
  X07: RefundInitiatedData;
  X08: RefundConfirmedData;
  'F-LINK': CastLinkData;
  P01: ReplacementRequestedData;
  P02: ReplacementReminderData;
  P03: ReplacementReceivedData;
  P04: InProductionData;
  P05: CastUpdateData;
  P06: CastUpdateData;
  P09: CastReleasedData;
  P10: GiftReleasedData;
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
    version: 1,
    subject: (d) => `Casting for ${d.project} has finished`,
    component: CastingClosed,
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
    version: 1,
    subject: (d) => `${d.project} has been cancelled`,
    component: ProjectCancelled,
  },
  X06: {
    version: 1,
    subject: () => 'An update on your gift purchase',
    component: GiftProjectCancelled,
  },
  X07: { version: 1, subject: () => 'Your refund has been initiated', component: RefundInitiated },
  X08: { version: 1, subject: () => 'Your refund has been processed', component: RefundConfirmed },
  'F-LINK': { version: 1, subject: (d) => `Your casting page: ${d.role}`, component: CastLink },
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
    version: 1,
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
};

export const EMAIL_TEMPLATE_IDS = Object.keys(templates) as EmailTemplateId[];

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  version: number;
}

export async function renderEmail<K extends EmailTemplateId>(
  id: K,
  data: EmailTemplateData[K],
): Promise<RenderedEmail> {
  const def = templates[id] as TemplateDef<EmailTemplateData[K]>;
  const element = def.component(data);
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { subject: def.subject(data), html, text, version: def.version };
}
