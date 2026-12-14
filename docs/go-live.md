# Go live: switching to real money

Not part of the beta (GR-35 out of scope). Every box below must be ticked before the API takes a live key. The
API enforces the last step: a live key (`sk_live_…`) makes it refuse to start unless `STRIPE_LIVE_MODE=true`, and
`STRIPE_LIVE_MODE=true` with a test key refuses too. `GET /api/health/version` shows the mode.

## 1. Decisions and copy (owner: Nai, with Daniel)

- [ ] P0 product decisions closed (target 18 Dec): refund policy, fees, review window, cancellation refunds
      (Q9), partial admin refunds (GR-32 question)
- [ ] Legal review done: terms, privacy policy, refund policy, consent text for fans and gift recipients
- [ ] Legal pages live on the web app (GR-33) with the approved copy: replace `content/legal/*.mdx`, bump the
      version constants and front matter together, then set `LEGAL_FINAL = true` ([legal.md](legal.md))
- [ ] Final email copy approved, including the policy-gated emails; then `EMAIL_POLICY_GATED_ENABLED=true`
      ([emails.md](emails.md))
- [ ] `SUPPORT_EMAIL` forwards to an inbox Nai and Daniel read (send a test reply to any email)
- [ ] Support inbox staffed and the support process in [beta-checklist.md](beta-checklist.md) rehearsed

## 2. Stripe account (owner: Daniel)

- [ ] Stripe account activated for live payments (business details, bank account, identity)
- [ ] Connect live settings match test mode: Express, United States, branding, platform profile reviewed by Stripe
- [ ] Payout schedule and platform fees confirmed against the P0 decisions (decided 11 Dec: after release + 7-day
      review, 10% plus Stripe fees). Set `PAYOUTS_AUTOMATIC=true` once a test-mode payout ran end to end
      ([payouts.md](payouts.md))
- [ ] Radar rules reviewed (block high risk, 3D Secure when requested)
- [ ] Dispute notifications go to Daniel

## 3. Live keys and webhooks (owner: Daniel)

- [ ] Live **restricted** key with only the permissions the API uses (Checkout Sessions, Payment Intents, Charges,
      Refunds, Transfers, Accounts, Account Links, Login Links, Balance Transactions: write where the API writes)
- [ ] Two live webhook endpoints, the same events as test mode ([deploy.md](deploy.md) "Stripe"), at
      `https://api.<domain>/api/stripe/webhook`; their secrets replace `STRIPE_WEBHOOK_SECRET` and
      `STRIPE_CONNECT_WEBHOOK_SECRET`. A live Connect endpoint also receives test events: the API ignores them.
- [ ] Test-mode creators cannot carry over: their Express accounts exist only in test mode. Every pilot creator
      sets up payouts again in live mode. Decide whether test projects are cancelled or archived first.

## 4. The switch (owner: Daniel, in a quiet hour)

1. Back up the database (on-demand snapshot).
2. On the API service set `STRIPE_SECRET_KEY` (live), both live webhook secrets and `STRIPE_LIVE_MODE=true`.
   Redeploy. The boot check refuses a half-done switch.
3. `GET /api/health/version` answers `"stripeMode": "live"`. Set the GitHub variable `EXPECT_STRIPE_MODE=live` in
   the production environment so the deploy smoke check expects it, and run the smoke check.
4. Live smoke test: a team member buys one spot with a real card, the creator side shows it, then refund it from
   the admin tools. Confirm the refund reaches the card and the `charge.refunded` webhook marks the order refunded.
5. Watch alerts and the Stripe dashboard closely for the first day.

## Rollback

Set the test key, test webhook secrets and `STRIPE_LIVE_MODE=false` again and redeploy. Live orders already paid
stay in Stripe's live account; refund them from the Stripe dashboard if needed.
