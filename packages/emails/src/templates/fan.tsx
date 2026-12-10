import { Link } from '@react-email/components';
import { ActionLayout, type EmailBrand, P, TransactionalLayout } from '../layouts/base.js';
import { formatMoney } from '../format.js';

// Fan emails (Email Reference, sections 01 to 04). Fans have no accounts:
// every email about an order carries their secure casting link (GR-53) and
// none says log in. Mystery recipients never see the role name or artwork.

/** The fan's own casting page, the same line in every order email. */
function CastPageLine({ castUrl }: { castUrl?: string | null }) {
  return castUrl ? (
    <P>
      Your casting page: <Link href={castUrl}>{castUrl}</Link>
    </P>
  ) : null;
}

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
  /** The cast member's page; absent for a gift buyer and a late payment (never in the cast). */
  castUrl?: string | null;
}
/** X07 */
export function RefundInitiated({ amountCents, currency, orderRef, castUrl }: RefundInitiatedData) {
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
      <CastPageLine castUrl={castUrl} />
    </TransactionalLayout>
  );
}

export interface CastLinkData {
  /** Null for a mystery gift recipient: the role stays a surprise. */
  role: string | null;
  project: string;
  /** The fan's secure casting page (GR-53). */
  castUrl: string;
  brand?: EmailBrand;
}
/** F04: the secure casting link, sent when the fan asks for a new one (resend form, GR-53). */
export function CastLink({ role, project, castUrl, brand }: CastLinkData) {
  return (
    <ActionLayout
      preview={`Your secure casting link for ${project}.`}
      heading="Your secure casting link"
      brand={brand}
      action={{ label: 'Open secure link', url: castUrl }}
    >
      <P>
        Here is the secure link to your casting page for {role ? `${role} in ${project}` : project}.
        Use it to see your casting details and add or update your photos. Don’t share it: anyone
        with the link can see your page.
      </P>
      <P>If you did not request it, you can ignore this email.</P>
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
  /** The fan's casting page, which shows the cancellation. */
  castUrl?: string | null;
}
/** X05: the creator cancelled (GR-24). To personal cast members, and to gift recipients who claimed. */
export function ProjectCancelled({
  project,
  creator,
  refund,
  giftRecipient,
  castUrl,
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
      <CastPageLine castUrl={castUrl} />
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
  /** As in X07. */
  castUrl?: string | null;
}
/** X08: once Stripe confirms the refund (charge.refunded). */
export function RefundConfirmed({ amountCents, currency, orderRef, castUrl }: RefundConfirmedData) {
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
      <CastPageLine castUrl={castUrl} />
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
  castUrl?: string | null;
}
/** P03: the fan submitted the requested replacements. */
export function ReplacementReceived({ project, castUrl }: ReplacementReceivedData) {
  return (
    <TransactionalLayout
      preview={`We’ve received your replacement materials for ${project}.`}
      heading="Replacement materials received"
    >
      <P>
        We’ve received your replacement materials for {project}. The creator will be able to access
        authorised submissions.
      </P>
      <CastPageLine castUrl={castUrl} />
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

export interface RefundIssueData {
  orderRef: string;
  supportEmail: string;
  castUrl?: string | null;
}
/** X09: Stripe could not complete the refund; the team follows up by hand (GR-24 refund failed). */
export function RefundIssue({ orderRef, supportEmail, castUrl }: RefundIssueData) {
  return (
    <TransactionalLayout
      preview={`An update about your refund for ${orderRef}.`}
      heading="An update about your refund"
    >
      <P>
        We encountered an issue with your refund for {orderRef}. Our team is reviewing it and will
        contact you with the next steps. You don’t need to do anything now.
      </P>
      <P>
        Questions? Write to <Link href={`mailto:${supportEmail}`}>{supportEmail}</Link>.
      </P>
      <CastPageLine castUrl={castUrl} />
    </TransactionalLayout>
  );
}

export interface ReleaseEstimateChangedData {
  project: string;
  /** Formatted estimates, e.g. "15 Feb 2027"; old is null when there was none. */
  oldEstimate: string | null;
  newEstimate: string;
  /** The creator's reason, if they gave one. */
  reason?: string | null;
  castUrl: string;
  brand?: EmailBrand;
}
/** P07: the creator moved the release estimate of a live project. Never names the role. */
export function ReleaseEstimateChanged({
  project,
  oldEstimate,
  newEstimate,
  reason,
  castUrl,
  brand,
}: ReleaseEstimateChangedData) {
  return (
    <ActionLayout
      preview={`The estimated release of ${project} is now ${newEstimate}.`}
      heading={`A new release estimate for ${project}`}
      brand={brand}
      action={{ label: 'Open my casting page', url: castUrl }}
    >
      <P>
        {oldEstimate
          ? `The estimated release has changed from ${oldEstimate} to ${newEstimate}.`
          : `The estimated release is now ${newEstimate}.`}
      </P>
      {reason ? <P>{reason}</P> : null}
      <P>Your applicable rights are unchanged.</P>
    </ActionLayout>
  );
}

/**
 * Policy-gated emails (GR-27): built now, sent only once GR-18 approves the policy and
 * EMAIL_POLICY_GATED_ENABLED is set. `policyText` is the approved, server-populated copy.
 */
export interface PolicyNoticeData {
  project: string;
  policyText: string;
  /** Secure action (cast page or report link) once approved; support email otherwise. */
  actionUrl?: string | null;
  supportEmail: string;
  caseId?: string | null;
  castUrl?: string | null;
}

function PolicyNotice({
  preview,
  heading,
  intro,
  actionLabel,
  data,
}: {
  preview: string;
  heading: string;
  intro: string;
  actionLabel: string;
  data: PolicyNoticeData;
}) {
  const body = (
    <>
      <P>{intro}</P>
      <P>{data.policyText}</P>
      {data.caseId ? <P>Reference: {data.caseId}</P> : null}
      <CastPageLine castUrl={data.castUrl} />
    </>
  );
  return (
    <ActionLayout
      preview={preview}
      heading={heading}
      action={{ label: actionLabel, url: data.actionUrl ?? `mailto:${data.supportEmail}` }}
    >
      {body}
    </ActionLayout>
  );
}

/** P08 (policy-gated): the release is delayed. */
export function ProductionDelay(data: PolicyNoticeData) {
  return (
    <PolicyNotice
      preview={`An update on the delay to ${data.project}.`}
      heading={`An update on the delay to ${data.project}`}
      intro={`The release of ${data.project} has been delayed.`}
      actionLabel="Contact support"
      data={data}
    />
  );
}

/** X01 (policy-gated): the release window was exceeded. */
export function DelayOptions(data: PolicyNoticeData) {
  return (
    <PolicyNotice
      preview={`Your options following the delay to ${data.project}.`}
      heading="Your options following a project delay"
      intro={`${data.project} has exceeded the applicable release window.`}
      actionLabel={data.actionUrl ? 'See my options' : 'Contact support'}
      data={data}
    />
  );
}

/** X02 (policy-gated): after release, ask whether the appearance matched. Never limits statutory rights. */
export function AppearanceReview(data: PolicyNoticeData) {
  return (
    <PolicyNotice
      preview={`How was your appearance in ${data.project}?`}
      heading="How was your appearance?"
      intro={`We hope you enjoyed ${data.project}. If the appearance does not match what was promised, let us know.`}
      actionLabel="Report an issue"
      data={data}
    />
  );
}

/** X03 (policy-gated): an issue report was received. */
export function IssueReceived(data: PolicyNoticeData) {
  return (
    <PolicyNotice
      preview={`We’ve received your report about ${data.project}.`}
      heading="Your casting issue has been received"
      intro={`We’ve received your report about ${data.project}. We’ll review the details and contact you with the next steps.`}
      actionLabel="Contact support"
      data={data}
    />
  );
}

/** X04 (policy-gated): how the issue was resolved. */
export function IssueResolved(data: PolicyNoticeData) {
  return (
    <PolicyNotice
      preview={`The resolution of your casting issue for ${data.project}.`}
      heading="Resolution of your casting issue"
      intro="If you have further questions, reply to this email."
      actionLabel="Contact support"
      data={data}
    />
  );
}

/** G03 (policy-gated): to a gift buyer whose gift is not claimed yet. Never reveals the recipient. */
export function GiftWaiting(data: PolicyNoticeData) {
  return (
    <PolicyNotice
      preview={`Your gift for ${data.project} has not yet been claimed.`}
      heading="Your mystery gift is waiting"
      intro={`Your gift for ${data.project} has not yet been claimed. You can share the existing gift link again.`}
      actionLabel="Manage gift"
      data={data}
    />
  );
}

/** G05 (policy-gated): the claim window ended. */
export function GiftExpired(data: PolicyNoticeData) {
  return (
    <PolicyNotice
      preview={`The claim window for your gift for ${data.project} has ended.`}
      heading="Your gift link has expired"
      intro={`The claim window for your gift for ${data.project} has ended. Contact support for the options available under the gift policy.`}
      actionLabel="Contact support"
      data={data}
    />
  );
}

export interface GiftReadyData {
  /** The buyer chose the role: they may see it. Never sent to the recipient. */
  role: string;
  project: string;
  recipientName: string;
  /** The link the buyer shares with the recipient (`/claim/{token}`). */
  claimUrl: string;
  /** The buyer's private management page (`/gift/manage/{token}`, F07). */
  manageUrl: string;
  /** Formatted date the claim link stops working. */
  claimBy: string;
  orderRef: string;
  amountCents: number;
  currency: string;
  /** Order status page with the receipt. */
  receiptUrl: string;
  brand?: EmailBrand;
}
/** G01: to the gift buyer once the payment is verified (GR-29), and again on request from F07. */
export function GiftReady(d: GiftReadyData) {
  return (
    <ActionLayout
      preview={`Your mystery gift for ${d.recipientName} in ${d.project} is ready.`}
      heading="Your mystery gift is ready"
      brand={d.brand}
      action={{ label: 'Manage gift', url: d.manageUrl }}
    >
      <P>
        You’ve purchased {d.role} in {d.project} as a mystery gift for {d.recipientName}. Send them
        the gift link yourself, by message or email:
      </P>
      <P>
        <Link href={d.claimUrl}>{d.claimUrl}</Link>
      </P>
      <P>
        The link works until {d.claimBy}. It doesn’t reveal the role: they’ll find out when the
        video is released.
      </P>
      <P>
        Keep your private management link safe: it shows whether your gift was claimed and lets you
        copy the gift link again. Don’t share it with the recipient.
      </P>
      <P>
        Receipt: order {d.orderRef}, {formatMoney(d.amountCents, d.currency)}.{' '}
        <Link href={d.receiptUrl}>View receipt</Link>
      </P>
    </ActionLayout>
  );
}

export interface GiftClaimedData {
  project: string;
  /** The name the buyer gave the recipient. */
  recipientName: string;
  /** The buyer's management page (F07). */
  manageUrl: string;
  brand?: EmailBrand;
}
/** G02: to the buyer once the recipient verified their email and took the gift (GR-30). */
export function GiftClaimed({ project, recipientName, manageUrl, brand }: GiftClaimedData) {
  return (
    <ActionLayout
      preview={`${recipientName} has accepted their gift for ${project}.`}
      heading="Your gift has been claimed"
      brand={brand}
      action={{ label: 'Manage gift', url: manageUrl }}
    >
      <P>
        {recipientName} has accepted their gift for {project}. We’ll guide them through their
        participation requirements.
      </P>
    </ActionLayout>
  );
}

export interface GiftVerifyEmailData {
  project: string;
  /** 6-digit code to type on the claim page. */
  code: string;
  /** The claim link with a one-time verification value: the same as typing the code. */
  verifyUrl: string;
  /** How long the code and link work. */
  minutes: number;
  brand?: EmailBrand;
}
/** G06: to the person claiming a mystery gift (GR-30). Never the role: the recipient must not learn it. */
export function GiftVerifyEmail({ project, code, verifyUrl, minutes, brand }: GiftVerifyEmailData) {
  return (
    <ActionLayout
      preview={`Your code is ${code}. Confirm your email to accept your mystery appearance.`}
      heading="Verify your email"
      brand={brand}
      action={{ label: 'Verify email', url: verifyUrl }}
    >
      <P>Confirm your email to continue accepting your mystery appearance in {project}.</P>
      <P>
        Your code: <strong>{code}</strong>
      </P>
      <P>
        The code and button work for {minutes} minutes. If you did not ask for this, you can ignore
        this email.
      </P>
    </ActionLayout>
  );
}

export interface GiftReadyForCastData {
  project: string;
  /** The recipient's secure casting page (GR-53). */
  castUrl: string;
  brand?: EmailBrand;
}
/** G07: to the recipient once their consent and required photos are in (GR-30). No role name. */
export function GiftReadyForCast({ project, castUrl, brand }: GiftReadyForCastData) {
  return (
    <ActionLayout
      preview={`You’re in the cast of ${project}.`}
      heading="Your moment on screen awaits"
      brand={brand}
      action={{ label: 'Open your casting page', url: castUrl }}
    >
      <P>
        Your gift has been accepted and your required materials and consent are confirmed for{' '}
        {project}. Watch your inbox for private Cast Updates and release news.
      </P>
      <P>
        Your casting page is private: use it to check your details or update your photos. Don’t
        share the link.
      </P>
    </ActionLayout>
  );
}

export interface GiftLinkReissuedData {
  project: string;
  /** The new claim link, or null once the gift is claimed (then only the management link changed). */
  claimUrl: string | null;
  manageUrl: string;
  claimBy: string | null;
  brand?: EmailBrand;
}
/** G10: to the buyer when support reissued the gift links (GR-32). The old links stop working. */
export function GiftLinkReissued({
  project,
  claimUrl,
  manageUrl,
  claimBy,
  brand,
}: GiftLinkReissuedData) {
  return (
    <ActionLayout
      preview={`New links for your gift in ${project}.`}
      heading="Your replacement gift link"
      brand={brand}
      action={{ label: 'Manage gift', url: manageUrl }}
    >
      {claimUrl ? (
        <>
          <P>
            Here is the new claim link for your gift in {project}. Share it with your recipient:
          </P>
          <P>
            <Link href={claimUrl}>{claimUrl}</Link>
          </P>
          {claimBy ? <P>It works until {claimBy}.</P> : null}
        </>
      ) : (
        <P>Here is your new private management link for your gift in {project}.</P>
      )}
      <P>The previous links are no longer valid. Keep the management link to yourself.</P>
    </ActionLayout>
  );
}

export interface FileRejectedData {
  project: string;
  /** The slot's label, e.g. "Selfie, face straight on". */
  item: string;
  castUrl: string;
  brand?: EmailBrand;
}
/**
 * F08: the malware scan rejected an upload and it was deleted (GR-39). Never names the role (mystery gifts,
 * GR-31); the item label is checked against the role name at send time.
 */
export function FileRejected({ project, item, castUrl, brand }: FileRejectedData) {
  return (
    <ActionLayout
      preview={`Please upload your ${item} for ${project} again.`}
      heading="Please upload that file again"
      brand={brand}
      action={{ label: 'Upload a new file', url: castUrl }}
    >
      <P>
        Our automatic security check could not accept the file you uploaded for {item} in {project},
        so we deleted it. Nobody else saw it.
      </P>
      <P>
        Please upload a different file, straight from your camera or phone gallery if you can. If
        this keeps happening, reply to this email and we will help.
      </P>
    </ActionLayout>
  );
}
