/**
 * GR-2 Stripe Connect test-mode spike. Throwaway: delete once GR-8 and GR-14
 * land. Proves the charge model: Express account onboarding, a Checkout
 * Session on the platform with metadata.order_id and transfer_group, and a
 * later (manually triggered) transfer of gross minus 10% to the creator.
 *
 * Test-mode keys only (sk_test_…), from the repo-root .env:
 *
 *   pnpm --filter @guestrole/api stripe:spike account                 # new Express account + onboarding link
 *   pnpm --filter @guestrole/api stripe:spike status <acct_id>        # charges/payouts enabled, details submitted
 *   pnpm --filter @guestrole/api stripe:spike checkout [cents]        # Checkout Session for a test role price
 *   pnpm --filter @guestrole/api stripe:spike transfer <cs_id> <acct_id>  # delayed transfer after payment
 *   pnpm --filter @guestrole/api stripe:spike refund <cs_id>          # refund, to see where it lands
 *
 * Cards: 4242 4242 4242 4242 succeeds, 4000 0000 0000 0002 is declined.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { config } from 'dotenv';
import Stripe from 'stripe';

config({ path: join(__dirname, '..', '..', '..', '..', '.env') });

const key = process.env.STRIPE_SECRET_KEY ?? '';
if (!key.startsWith('sk_test_')) {
  console.error('Set STRIPE_SECRET_KEY to a test-mode key (sk_test_…) in the repo-root .env');
  process.exit(1);
}
const stripe = new Stripe(key);
const webUrl = process.env.WEB_URL ?? 'http://localhost:5173';
const COMMISSION_RATE = 0.1;

async function account() {
  const acct = await stripe.accounts.create({
    type: 'express',
    country: 'US',
    capabilities: { transfers: { requested: true } },
    business_type: 'individual',
    metadata: { spike: 'GR-2' },
  });
  const link = await stripe.accountLinks.create({
    account: acct.id,
    type: 'account_onboarding',
    refresh_url: `${webUrl}/studio/payouts?refresh=1`,
    return_url: `${webUrl}/studio/payouts?return=1`,
  });
  console.log({ account: acct.id, onboardingUrl: link.url });
}

async function status(accountId: string) {
  const acct = await stripe.accounts.retrieve(accountId);
  console.log({
    account: acct.id,
    charges_enabled: acct.charges_enabled,
    payouts_enabled: acct.payouts_enabled,
    details_submitted: acct.details_submitted,
    transfers: acct.capabilities?.transfers,
    currently_due: acct.requirements?.currently_due,
    disabled_reason: acct.requirements?.disabled_reason,
  });
}

async function checkout(cents = 2500) {
  const orderId = randomUUID(); // stands in for orders.id
  const session = await stripe.checkout.sessions.create(
    {
      mode: 'payment',
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: cents,
            product_data: { name: 'Getaway Driver (The Midnight Heist)' },
          },
        },
      ],
      client_reference_id: orderId,
      metadata: { order_id: orderId },
      payment_intent_data: { transfer_group: orderId, metadata: { order_id: orderId } },
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60, // Stripe minimum, = reservation TTL
      success_url: `${webUrl}/order/${orderId}/status?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${webUrl}/?cancelled=1`,
    },
    { idempotencyKey: `checkout:${orderId}` },
  );
  console.log({ orderId, session: session.id, url: session.url });
}

async function transfer(sessionId: string, accountId: string) {
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ['payment_intent.latest_charge.balance_transaction'],
  });
  if (session.payment_status !== 'paid') throw new Error(`Session is ${session.payment_status}`);
  const pi = session.payment_intent as Stripe.PaymentIntent;
  const charge = pi.latest_charge as Stripe.Charge;
  const bt = charge.balance_transaction as Stripe.BalanceTransaction;
  const gross = charge.amount;
  const commission = Math.round(gross * COMMISSION_RATE);
  const t = await stripe.transfers.create(
    {
      amount: gross - commission,
      currency: charge.currency,
      destination: accountId,
      transfer_group: pi.transfer_group ?? undefined,
      // Waits for the charge's funds to be available instead of failing on a low balance.
      source_transaction: charge.id,
      metadata: { order_id: session.metadata?.order_id ?? '' },
    },
    { idempotencyKey: `transfer:${session.metadata?.order_id}` },
  );
  console.log({
    charge: charge.id,
    gross,
    stripeFee: bt.fee, // lands on the platform (merchant of record)
    commission,
    transferred: t.amount,
    platformNet: gross - bt.fee - t.amount,
    transfer: t.id,
  });
}

async function refund(sessionId: string) {
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const r = await stripe.refunds.create({ payment_intent: session.payment_intent as string });
  console.log({ refund: r.id, amount: r.amount, status: r.status });
  console.log(
    'If a transfer exists, reverse it: stripe.transfers.createReversal(tr_…). Refunds debit the platform.',
  );
}

const [cmd, a, b] = process.argv.slice(2);
const run: Record<string, () => Promise<void>> = {
  account,
  status: () => status(a),
  checkout: () => checkout(a ? Number(a) : undefined),
  transfer: () => transfer(a, b),
  refund: () => refund(a),
};
(
  run[cmd] ??
  (async () => console.error('Commands: account | status | checkout | transfer | refund'))
)().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
