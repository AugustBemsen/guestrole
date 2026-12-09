# Stripe Connect onboarding (GR-8)

Charge model: [decision 0001](decisions/0001-stripe-connect-charge-model.md) (separate charges and transfers,
Express accounts, US only).

## Flow

1. Studio (C08 publish gate or C11) calls `POST /api/stripe/connect/start` and redirects the browser to the returned
   `url`. The first call creates the creator's Express account (transfers capability) and stores
   `creators.stripe_account_id`. The creator row is locked during creation and Stripe gets an idempotency key, so
   double clicks and retries never make a second account.
2. Stripe sends the creator back to `WEB_URL/studio/stripe/return`. That page calls `POST /api/stripe/connect/sync`,
   which re-reads the account and stores `stripe_ready` and `stripe_requirements_due`.
3. If the link expired, Stripe sends the creator to `WEB_URL/studio/stripe/refresh`, which calls
   `POST /api/stripe/connect/refresh` for a new link.
4. C11 shows `GET /api/stripe/connect/status` and opens the Express dashboard with `POST /api/stripe/connect/dashboard`. The dashboard link answers 409 `stripe_onboarding_incomplete` until the details are submitted.

## Readiness

`stripe_ready = details_submitted AND transfers capability active AND payouts_enabled AND no disabled_reason`
(`apps/api/src/modules/stripe/readiness.ts`). Publishing (GR-5) is blocked with `stripe_not_ready` until it is true.

## account.updated

`ConnectService.applyAccount` stores readiness for the creator who owns the account. The Stripe webhook endpoint
(GR-15) routes `account.updated` events to it. When requirements are currently or past due it sends C-E05
(`/studio/payouts`), at most once per 24 hours per creator (`creators.stripe_requirements_emailed_at`).

## Testing

All Stripe calls go through `StripeGateway`. E2E tests replace its methods with an in-memory fake, so they need no
keys or network. A manual run in Stripe test mode is still to do once test keys are available (see decision 0001).
