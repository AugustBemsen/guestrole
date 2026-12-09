# 0001: Stripe Connect charge model (GR-2 spike)

- Status: proposed (needs the manual test-mode run below, then Daniel's sign-off)
- Date: 9 Dec 2026
- Sources: Stripe docs, [separate charges and transfers](https://docs.stripe.com/connect/marketplace/tasks/accept-payment/separate-charges-and-transfers), [Connect account balances](https://docs.stripe.com/connect/account-balances), [limited inventory / Checkout expiry](https://docs.stripe.com/payments/checkout/managing-limited-inventory). Stripe Node SDK 23, API version `2026-11-18.endive`.

## Decision

Use **separate charges and transfers** with **Express** connected accounts.

1. The fan pays on the **platform** account through Checkout (`mode=payment`, USD, server price). The session sets
   `client_reference_id` and `metadata.order_id`, and `payment_intent_data.transfer_group = order_id`. GuestRole is the
   merchant of record.
2. Nothing moves to the creator at payment time. When an order becomes **eligible** (video released and the
   review window has passed; the exact rule is a P0 decision, GR-18), GuestRole creates a Transfer of
   `gross − commission` (10%, `Math.round`) to the creator's account with `transfer_group = order_id` and
   `source_transaction = charge_id`, so it never fails on a low platform balance.
3. Creators onboard with Express hosted onboarding (account links). `stripe_ready` = `details_submitted` and the
   `transfers` capability `active` (plus `payouts_enabled` before the first transfer).

## Findings

| Question                   | Answer                                                                                                                                                                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Charge type                | Separate charges and transfers. Destination charges would move funds at payment time, which is the opposite of "pay after fulfilment". Direct charges would make the creator the merchant of record.                                                                                   |
| Where Stripe fees land     | On the platform. With SCT the platform is merchant of record, and its balance is debited for Stripe fees, refunds and chargebacks. The real fee is on the charge's balance transaction (`balance_transaction.fee`), which GR-15 stores in `orders.stripe_fee_cents`.                   |
| Refunds and disputes       | Both hit the platform balance first (the charge is on the platform). If a transfer was already made, recover it with a transfer reversal. Until an order is eligible there is no transfer, so a refund before release costs the creator nothing and the platform loses the Stripe fee. |
| How long funds can be held | Stripe's documented holding period for platforms holding funds: **2 years in the US**, 90 days in most other countries (10 days in Thailand). Stripe asks that funds be held only for a clear purpose with a commitment to transfer on an event, which "pay on release" is.            |
| US-only                    | SCT is supported for US platforms; transfers must stay in the platform's region except cross-border payouts between US, CA, UK, EEA and CH. A US platform with US Express creators is fine. Non-US creators are a P0 question (GR-18).                                                 |
| Checkout expiry            | `expires_at` must be 30 minutes to 24 hours ahead. Reservation TTL defaults to 30 minutes (the minimum), and `checkout.session.expired` returns the spot (GR-14, GR-15).                                                                                                               |
| Negative balances          | The platform is responsible for creators' negative balances under SCT. Holding funds until eligibility keeps that exposure near zero.                                                                                                                                                  |

## Stripe IDs the schema stores

Connected account `acct_…` (`creators.stripe_account_id`), Checkout Session `cs_…`, PaymentIntent `pi_…`, Charge `ch_…`
(`orders.stripe_*`). Still to add with the ledger (GR-26): balance transaction `txn_…` (for the fee), transfer `tr_…`,
refund `re_…`, dispute `dp_…`.

## Payout states for the ledger

`pending` (paid, not yet eligible) → `eligible` (release confirmed and review window passed) → `paid` (transfer
created). Side states: `held` (dispute or admin hold; no transfer until resolved) and `failed` (transfer request
failed and needs a retry; Stripe does not retry transfers). `orders.payout_status` has the first four today; add
`failed` with the payouts table once GR-18 closes, and record a `reversed` flag on the transfer row rather than as a
payout state.

## Manual test-mode run (to complete the spike)

Needs `STRIPE_SECRET_KEY=sk_test_…` in the repo-root `.env`. Script: `apps/api/scripts/stripe-spike/spike.ts`.

1. `pnpm --filter @guestrole/api stripe:spike account`, then open the onboarding URL and use Stripe's test data.
2. `… stripe:spike status acct_…`: expect `details_submitted`, `charges_enabled` and `payouts_enabled` true.
3. `… stripe:spike checkout 2500`, then pay with 4242 4242 4242 4242 (and retry with 4000 0000 0000 0002 to see the decline).
4. Later, `… stripe:spike transfer cs_… acct_…`: prints gross, the actual Stripe fee, commission, the transfer and
   the platform's net.
5. Optional: `… stripe:spike refund cs_…` to see the refund land on the platform.

Record the IDs printed in each step here (or in the Notion decision log), then archive the script after GR-8 and GR-14.
