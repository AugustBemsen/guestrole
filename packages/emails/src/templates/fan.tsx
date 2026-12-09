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
  brand?: EmailBrand;
}
/** F01: sent only after a verified payment event. */
export function CastConfirmed({ role, project, orderRef, passUrl, brand }: CastConfirmedData) {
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
