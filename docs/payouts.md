# Creator payouts (GR-40)

Decision (Nai, 11 Dec 2026): creators are paid through Stripe Connect after the film is released and the seven-day
fulfilment review has passed. GuestRole keeps 10% commission plus the Stripe fees (separate charges and transfers).

## Flow

1. Release (GR-25) sets `orders.eligible_at` = release + `REVIEW_WINDOW_DAYS`.
2. `PayoutEligibilityJob` (hourly) moves paid orders past `eligible_at` from `pending` to `eligible`.
3. `CreatorPayoutJob` (`creator-payouts`, daily 10:00 UTC, only when `PAYOUTS_AUTOMATIC=true`; it still records a
   heartbeat when off) makes one `payouts` row per creator and currency for every payable order, then one Stripe
   Transfer to the creator's connected account:
   - amount = sum of the orders' ledger net (`earnings/ledger.ts`): gross − 10% − actual Stripe fee − partial
     admin refunds;
   - `transfer_group` and idempotency key `payout:{payoutId}`;
   - success: payout and orders `paid`; C-E13 tells the creator the next morning.
4. `C10` shows the money under paid.

## What is never paid

- Orders not `eligible` (review window running, `held` by an admin or a failed payout), not `paid`
  (refunded, disputed), owed back (`needs_refund`), with an open full refund, or with an unknown Stripe fee.
- Orders already in a payout that is not `failed`.
- Creators who are restricted, paused by an admin, not Stripe-ready or without a connected account.
- A batch whose net is 0 or less (partial refunds): skipped with a `payout_failed` alert.

## Failure and safety

- Two runners: the creator row is locked `FOR UPDATE` while a payout is built, and a payout is leased
  (`payouts.leased_until`) while its transfer is made, so only one runner talks to Stripe about it.
- Lost responses: before creating a transfer the job looks one up by its `transfer_group`. Stripe idempotency keys
  last 24 hours; the group lookup works for ever.
- Errors Stripe may not have seen (network, 5xx, insufficient platform balance) keep the payout `pending`
  (`attempts`, `last_error`) for the next run; after 5 attempts, or at once for a refusal (invalid request,
  permissions), the payout is `failed`, its orders `held` and a `payout_failed` alert goes out.
- Admin: pause/resume a creator, hold/release one order, retry a failed payout ([admin.md](admin.md)).
- While a payout is unsettled its orders can't be refunded or held (409 `payout_in_progress`).
- After payout: an admin refund raises `refund_after_payout`, a dispute `dispute_after_payout`, a
  `transfer.reversed` webhook `transfer_reversed`. Recovering money from a creator is a manual dashboard step.

## Not built yet (payments PDF, 11 Dec)

Evidence approval and per-appearance timestamps before the review starts, freezing earnings on a complaint
(use the order hold), automatic recovery after a lost dispute, country configuration and exports. See the decision
log in `docs/decisions.md`.
