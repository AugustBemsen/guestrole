import { Link } from '@react-email/components';
import { ActionLayout, type EmailBrand, P, TransactionalLayout } from '../layouts/base.js';
import { formatMoney } from '../format.js';

// Fan emails (Email Reference, sections 01 and 04). No persistent fan
// dashboard link; links are action-specific and expiring.

export interface CastConfirmedData {
  role: string;
  project: string;
  orderRef: string;
  /** Expiring order view link (casting pass / receipt). */
  passUrl: string;
  /** The fan's secure casting page (GR-53): casting details, add or replace photos. */
  castUrl: string;
  brand?: EmailBrand;
}
/** F01: sent only after a verified payment event. */
export function CastConfirmed({
  role,
  project,
  orderRef,
  passUrl,
  castUrl,
  brand,
}: CastConfirmedData) {
  return (
    <ActionLayout
      preview={`Your purchase of ${role} in ${project} is confirmed.`}
      heading="You’re officially in the cast!"
      brand={brand}
      action={{ label: 'Download casting pass / receipt', url: passUrl }}
    >
      <P>
        Your purchase of {role} in {project} is confirmed. Keep an eye on your inbox for private
        Cast Updates and your moment on screen.
      </P>
      <P>
        See your casting details and add or update your photos any time on{' '}
        <Link href={castUrl}>your casting page</Link>. Keep this email: the link is private to you.
      </P>
      <P>Order: {orderRef}</P>
    </ActionLayout>
  );
}

export interface ConfirmingPaymentData {
  project: string;
  brand?: EmailBrand;
}
/** F02 */
export function ConfirmingPayment({ project, brand }: ConfirmingPaymentData) {
  return (
    <TransactionalLayout
      preview={`We’re checking your payment for ${project}.`}
      heading="We’re confirming your payment"
      brand={brand}
    >
      <P>We’re checking your payment for {project}. Please do not pay again.</P>
      <P>We’ll email you once its status is confirmed.</P>
    </TransactionalLayout>
  );
}

export interface PaymentNotCompletedData {
  role: string;
  project: string;
  castingUrl: string;
  brand?: EmailBrand;
}
/** F03 */
export function PaymentNotCompleted({ role, project, castingUrl, brand }: PaymentNotCompletedData) {
  return (
    <ActionLayout
      preview={`Your purchase of ${role} in ${project} was not confirmed.`}
      heading="Your payment wasn’t completed"
      brand={brand}
      action={{ label: 'Return to casting page', url: castingUrl }}
    >
      <P>
        Your purchase of {role} in {project} was not confirmed. Availability may have changed.
      </P>
    </ActionLayout>
  );
}

export interface RefundInitiatedData {
  amountCents: number;
  currency: string;
  orderRef: string;
}
/** X07 */
export function RefundInitiated({ amountCents, currency, orderRef }: RefundInitiatedData) {
  const amount = formatMoney(amountCents, currency);
  return (
    <TransactionalLayout
      preview={`A refund of ${amount} has been initiated.`}
      heading="Your refund has been initiated"
    >
      <P>
        A refund of {amount} for order {orderRef} has been initiated. Processing times depend on
        your payment provider.
      </P>
    </TransactionalLayout>
  );
}

export interface CastLinkData {
  role: string;
  project: string;
  /** The fan's secure casting page (GR-53). */
  castUrl: string;
  brand?: EmailBrand;
}
/** F-LINK: a fresh casting page link, sent when the fan asks for one (resend form). */
export function CastLink({ role, project, castUrl, brand }: CastLinkData) {
  return (
    <ActionLayout
      preview={`Your casting page for ${role} in ${project}.`}
      heading="Your casting page"
      brand={brand}
      action={{ label: 'Open my casting page', url: castUrl }}
    >
      <P>
        Here is your private link for {role} in {project}. Use it to see your casting details and
        add or update your photos. Don’t share it: anyone with the link can see your page.
      </P>
      <P>If you didn’t ask for this link, you can ignore this email.</P>
    </ActionLayout>
  );
}

export interface InProductionData {
  project: string;
  creator: string;
  /** The fan's secure casting page (GR-53): details, photos, and later Cast Updates. */
  castUrl: string;
  brand?: EmailBrand;
}
/** P04: casting has finished (GR-23). To paid cast members; gift recipients only once claimed. */
export function InProduction({ project, creator, castUrl, brand }: InProductionData) {
  return (
    <ActionLayout
      preview={`Casting for ${project} has finished.`}
      heading="We’re in production!"
      brand={brand}
      action={{ label: 'Open my casting page', url: castUrl }}
    >
      <P>
        Casting for {project} has finished. {creator} is bringing the video to life. Look out for
        private Cast Updates.
      </P>
    </ActionLayout>
  );
}

export interface ProjectCancelledData {
  project: string;
  creator: string;
  /** What the fan gets back. Absent for a gift recipient (the buyer is refunded) and a disputed payment. */
  refund?: { amountCents: number; currency: string };
  /** The fan received this spot as a gift. */
  giftRecipient?: boolean;
}
/** X05: the creator cancelled (GR-24). To personal cast members, and to gift recipients who claimed. */
export function ProjectCancelled({
  project,
  creator,
  refund,
  giftRecipient,
}: ProjectCancelledData) {
  return (
    <TransactionalLayout
      preview={`${project} has been cancelled.`}
      heading={`${project} has been cancelled`}
    >
      <P>Unfortunately, {creator} has cancelled this project.</P>
      {refund ? (
        <P>
          You will be refunded {formatMoney(refund.amountCents, refund.currency)} to your original
          payment method. We’ll email you when the refund starts and again when it is confirmed.
        </P>
      ) : giftRecipient ? (
        <P>The person who gave you this gift is being refunded. There is nothing you need to do.</P>
      ) : (
        <P>We’ll contact you about any applicable refund.</P>
      )}
      <P>Your photos are no longer shared with the creator.</P>
    </TransactionalLayout>
  );
}

export interface GiftProjectCancelledData {
  project: string;
  refund: { amountCents: number; currency: string };
  /** The recipient claimed the gift and has been told too. */
  recipientNotified: boolean;
}
/** X06: to a gift buyer when the project is cancelled (GR-24). */
export function GiftProjectCancelled({
  project,
  refund,
  recipientNotified,
}: GiftProjectCancelledData) {
  return (
    <TransactionalLayout
      preview={`${project} has been cancelled.`}
      heading="An update on your gift purchase"
    >
      <P>The project associated with your gift, {project}, has been cancelled.</P>
      <P>
        You will be refunded {formatMoney(refund.amountCents, refund.currency)} to your original
        payment method. We’ll email you when the refund starts and again when it is confirmed.
      </P>
      {recipientNotified ? <P>We’ve let the person you gave it to know.</P> : null}
    </TransactionalLayout>
  );
}

export interface RefundConfirmedData {
  amountCents: number;
  currency: string;
  orderRef: string;
}
/** X08: once Stripe confirms the refund (charge.refunded). */
export function RefundConfirmed({ amountCents, currency, orderRef }: RefundConfirmedData) {
  const amount = formatMoney(amountCents, currency);
  return (
    <TransactionalLayout
      preview={`Your refund of ${amount} has been processed.`}
      heading="Your refund has been processed"
    >
      <P>
        Your refund of {amount} for order {orderRef} has been confirmed by our payment provider. It
        can take a few business days to appear on your statement.
      </P>
    </TransactionalLayout>
  );
}

export interface ReplacementRequestedData {
  creator: string;
  project: string;
  /** Labels of the requested items, for example "Selfie, face straight on". */
  items: string[];
  reason: string;
  /** The fan's casting page opened on the request (GR-53 link with `?request=`). */
  castUrl: string;
  /** For example "16 December 2026". */
  dueOn: string;
  brand?: EmailBrand;
}
/** P01: the creator asked for replacements (GR-21). Never names the role (mystery gifts, GR-31). */
export function ReplacementRequested({
  creator,
  project,
  items,
  reason,
  castUrl,
  dueOn,
  brand,
}: ReplacementRequestedData) {
  return (
    <ActionLayout
      preview={`${creator} needs replacement materials for ${project}.`}
      heading="New casting materials requested"
      brand={brand}
      action={{ label: 'Submit replacements', url: castUrl }}
    >
      <P>
        {creator} needs a replacement for the following materials: {items.join(', ')}.
      </P>
      <P>Reason: {reason}</P>
      <P>Only resubmit the requested items, by {dueOn}.</P>
    </ActionLayout>
  );
}

export interface ReplacementReminderData {
  project: string;
  castUrl: string;
  dueOn: string;
  brand?: EmailBrand;
}
/** P02: the replacement request is still open after 3 days. */
export function ReplacementReminder({ project, castUrl, dueOn, brand }: ReplacementReminderData) {
  return (
    <ActionLayout
      preview={`Your replacement materials for ${project} are still outstanding.`}
      heading="A reminder about your casting materials"
      brand={brand}
      action={{ label: 'Submit replacements', url: castUrl }}
    >
      <P>
        Your replacement submission for {project} is still outstanding. Please send it by {dueOn}.
      </P>
    </ActionLayout>
  );
}

export interface ReplacementReceivedData {
  project: string;
}
/** P03: the fan submitted the requested replacements. */
export function ReplacementReceived({ project }: ReplacementReceivedData) {
  return (
    <TransactionalLayout
      preview={`We’ve received your replacement materials for ${project}.`}
      heading="Replacement materials received"
    >
      <P>
        We’ve received your replacement materials for {project}. The creator will be able to access
        authorised submissions.
      </P>
    </TransactionalLayout>
  );
}

export interface CastUpdateData {
  creator: string;
  project: string;
  /** The creator's message as typed; line breaks become paragraphs. */
  message: string;
  /** The recipient's own `/u/{token}` viewer link (30 days), when the update has media. Never an attachment. */
  mediaUrl: string | null;
  mediaKind: 'image' | 'clip' | null;
  /** The fan's secure casting page (GR-53). */
  castUrl: string;
  brand?: EmailBrand;
}

function UpdateBody({
  message,
  mediaUrl,
  mediaKind,
  castUrl,
  closing,
}: CastUpdateData & { closing: string }) {
  return (
    <>
      {message
        .split(/\n{2,}|\r\n\r\n/)
        .filter((p) => p.trim())
        .map((p, i) => (
          <P key={i}>{p.trim()}</P>
        ))}
      {mediaUrl && (
        <P>
          {mediaKind === 'clip'
            ? 'There is a private clip with this update'
            : 'There is a private image with this update'}
          : <Link href={mediaUrl}>view it here</Link>. The link is just for you and works for 30
          days.
        </P>
      )}
      <P>{closing}</P>
      <P>
        Your casting page: <Link href={castUrl}>{castUrl}</Link>
      </P>
    </>
  );
}

/** P05: a private update to the whole cast. No role name or role artwork: a recipient may be a mystery gift. */
export function CastUpdate(data: CastUpdateData) {
  return (
    <ActionLayout
      preview={`A private Cast Update from ${data.creator} for ${data.project}.`}
      heading={`A private Cast Update from ${data.creator}`}
      brand={data.brand}
      action={
        data.mediaUrl
          ? { label: 'View private media', url: data.mediaUrl }
          : { label: 'Open your casting page', url: data.castUrl }
      }
    >
      <UpdateBody {...data} closing="This update is exclusively for the cast." />
    </ActionLayout>
  );
}

/** P06: a private update to selected roles or spots. Same secrecy rules as P05. */
export function PersonalUpdate(data: CastUpdateData) {
  return (
    <ActionLayout
      preview={`A personal update from ${data.creator} for ${data.project}.`}
      heading={`A personal update from ${data.creator}`}
      brand={data.brand}
      action={
        data.mediaUrl
          ? { label: 'View private media', url: data.mediaUrl }
          : { label: 'Open your casting page', url: data.castUrl }
      }
    >
      <UpdateBody {...data} closing="This update was sent specifically to you." />
    </ActionLayout>
  );
}

export interface CastReleasedData {
  project: string;
  creator: string;
  /** The creator's release message, if any. */
  message: string | null;
  releaseUrl: string;
  castUrl: string;
  brand?: EmailBrand;
}
/** P09: the video is out. Same copy for gift recipients: no role name or artwork. */
export function CastReleased({
  project,
  creator,
  message,
  releaseUrl,
  castUrl,
  brand,
}: CastReleasedData) {
  return (
    <ActionLayout
      preview={`${project} is ready to watch.`}
      heading="Your moment on screen is here!"
      brand={brand}
      action={{ label: 'Watch video', url: releaseUrl }}
    >
      <P>{project} is ready to watch.</P>
      {message && (
        <P>
          A message from {creator}: {message}
        </P>
      )}
      <P>Enjoy your moment in the spotlight.</P>
      <P>
        Your casting page: <Link href={castUrl}>{castUrl}</Link>
      </P>
    </ActionLayout>
  );
}

export interface GiftReleasedData {
  project: string;
  /** The project's public page, when it has one. */
  projectUrl: string | null;
  brand?: EmailBrand;
}
/** P10: to the gift buyer. Nothing about the recipient (no name, email, role or link of theirs). */
export function GiftReleased({ project, projectUrl, brand }: GiftReleasedData) {
  const body = (
    <P>{project} has been released. Your gift recipient has received their viewing instructions.</P>
  );
  return projectUrl ? (
    <ActionLayout
      preview={`${project} has been released.`}
      heading="Their mystery appearance is ready"
      brand={brand}
      action={{ label: 'View public project', url: projectUrl }}
    >
      {body}
    </ActionLayout>
  ) : (
    <TransactionalLayout
      preview={`${project} has been released.`}
      heading="Their mystery appearance is ready"
    >
      {body}
    </TransactionalLayout>
  );
}
