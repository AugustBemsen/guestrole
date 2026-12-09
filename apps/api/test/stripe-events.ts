import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import { uniq } from './fixtures';

/** A webhook signing secret made at runtime (never a literal in source). */
export const testWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

/** A minimal Stripe event; only the fields our handlers read are filled in. */
export function stripeEvent(type: string, object: Record<string, unknown>, id = uniq('evt_')) {
  return {
    id,
    object: 'event',
    type,
    api_version: '2026-11-18.endive',
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: { object },
  };
}

export function sessionObject(orderId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: uniq('cs_test_'),
    object: 'checkout.session',
    client_reference_id: orderId,
    metadata: { order_id: orderId },
    payment_status: 'paid',
    status: 'complete',
    payment_intent: uniq('pi_'),
    ...overrides,
  };
}

/** Body and Stripe-Signature header for an event, signed like Stripe does. */
export function signed(event: object, secret: string) {
  const payload = JSON.stringify(event);
  const header = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  return { payload, header };
}
