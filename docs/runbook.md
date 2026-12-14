# Runbook (GR-34)

What to do when something goes wrong during the beta. Alerts arrive as A-ALERT emails at `ADMIN_ALERT_EMAIL`
(set it to Daniel's address in production). Each names a record ID; open it in the admin console (`docs/admin.md`)
or the database. Logs carry IDs only: emails, object keys and tokens are replaced by `[email]`, `[object-key]`
and `[token]` (`apps/api/src/common/safe-logger.ts`).

## A Stripe webhook failed (`webhook_failed`)

1. The alert names the Stripe event (`stripe_event evt_…`). Stripe retries for 3 days, so a fix deployed in that
   time heals it on its own; the alert is sent once per event however often it retries.
2. Read the error in the alert and the API logs around that time.
3. After a fix, resend the event from the Stripe dashboard (Developers, Events, Resend). Processing is
   idempotent (`stripe_events` table), so a resend never duplicates an order, fee or email.
4. If the order is still wrong, open it in the admin console (`GET /api/admin/orders/:id`) and fix it with an
   action (refund, reissue link), never by hand in the database.

## A reservation looks stuck

A fan says a spot shows as taken but nobody bought it.

1. Find the order in the admin console: payment status `pending`, spot state `reserved`.
2. The reservation sweeper (every 5 minutes) releases pending orders past `reservation_expires_at` (30 minutes).
   If the order is older than that, check `GET /api/health/jobs`: a stale `reservation-sweeper` means the
   scheduler is down on this instance. Restart the API.
3. If the fan actually paid (Stripe shows a succeeded payment), the webhook will fulfil it; do not release it by
   hand. A late payment for a spot sold to someone else is refunded automatically (`late_payment` alert).

## A refund failed (`refund_failed`)

1. The refund job retries up to 8 attempts (`REFUND_MAX_ATTEMPTS`) with backoff, then marks the refund `failed`, alerts once and emails the buyer
   (X09).
2. Check the reason in the admin order view (`refund.lastError`) and in the Stripe dashboard.
3. Refund by hand in the Stripe dashboard if needed. The `charge.refunded` webhook then marks the order refunded.

## Fees could not be read (`fee_read_failed`)

The order is paid but its Stripe fee is unknown, so the ledger shows the fee as pending and the order cannot go
into a payout. Check the payment in Stripe, then run `pnpm ledger:reconcile --project <id>` to compare.

## Server errors (`server_error`)

One alert per route and error type per hour. The route is the pattern (`GET /api/cast/:token`). Find the full
error in the logs at that time. A 503 `Email webhook not configured` or a Stripe webhook 503 means a missing
secret in the environment.

## Rate limits

- Every route allows 100 requests a minute per IP. Tighter limits are in the controllers (`@Throttle`); login is
  10 per 15 minutes per IP and email.
- Counters live in the `rate_limits` table, shared by every API instance. To unblock someone, delete their rows:
  `DELETE FROM rate_limits;` clears every counter (safe: they rebuild). `RATE_LIMIT_ENABLED=false` turns limits
  off entirely; never in production.
- Behind a proxy or CDN the API trusts one hop (`trust proxy 1`) for the client IP. With two hops, every client
  shares one IP: raise it.

## Abandoned uploads (Q13)

The hourly cleanup job deletes the files of fans who uploaded but never paid, after 7 days without activity
(`ABANDONED_UPLOAD_RETENTION_DAYS`), and clears their name and email. Fans with an order in progress or paid are
never touched. Upload slots never confirmed are removed after 7 days. Material rows stay, marked `deleted`.

## Malware scanning (`malware_found`, `scan_failed`)

`malware_found`: nothing to undo. The file is already deleted, the fan was emailed (F08) and the creator never saw
it. If one fan keeps hitting it, contact them through support. `scan_failed`: uploads are waiting in
`pending_scan` and nobody can see them. Check that clamd is up and reachable from the API (`CLAMD_HOST`,
`CLAMD_PORT`), that its signatures update, and that `StreamMaxLength` is at least `30M`. Waiting files retry on
their own (backoff up to an hour); to retry at once: `UPDATE materials SET scan_next_at = now() WHERE access_state
= 'pending_scan'`. Never set them `available` by hand.

## The API does not start after a deploy

With `NODE_ENV=production` the API checks its environment first and exits with every problem listed in the deploy
log ("Production environment is not ready"). Fix each variable on the API service ([deploy.md](deploy.md)
"Environment") and redeploy. The previous release keeps serving until the new one is healthy.

## A scheduled job is stale (`/api/health/jobs` answers 503)

The answer names the job. Its `lastError` is in the `job_heartbeats` table. A stale `email-outbox` means no
emails are going out: check the Resend dashboard and the `domain_events` rows with `last_error`. If every job is
stale, the scheduler is down on this instance (or `JOBS_ENABLED=false` everywhere): restart the API.

## Backups

Before the beta, on the Postgres provider:

1. Turn on point-in-time recovery (at least 7 days).
2. Restore once to a scratch database at a time a few minutes ago.
3. Point a local API at it (`DATABASE_URL`), run `pnpm migration:run` (should report nothing pending) and
   `GET /api/health`.
4. Count rows in `orders`, `participants` and `materials` against production. Record the date and result here.

Media lives in the S3 private bucket. Turn on versioning or the provider's backup so a deleted object can be
recovered within 7 days.

| Date | Restore tested by | Result |
| ---- | ----------------- | ------ |
|      |                   |        |

## Acceptance run (Stripe test mode)

Needs Stripe test keys and the web app.

1. Publish a project with a one-spot role.
2. Open the role page in two browsers, fill both drafts, press Pay in both within a second.
3. One gets Stripe Checkout; the other gets "sold out" (or a reserved message). Pay with `4242 4242 4242 4242`.
4. Pay a second time with `4000 0000 0000 0002` (declined): no spot, no cast record.
5. Resend the `checkout.session.completed` event from the dashboard: still one order, one F01.
6. Record the result in `docs/acceptance.md`.

## A creator payout failed (`payout_failed`) or was reversed (GR-40)

1. Open the creator in the admin console: the payout shows `failed` with `lastError` and its orders are `held`.
2. Fix the cause in Stripe (account restricted, insufficient platform balance, wrong currency).
3. `POST /admin/payouts/:id/retry` with a reason. It pays at once; nothing is sent twice because the job looks the
   transfer up by `transfer_group = payout:{id}` before creating one.
4. `transfer_reversed`, `refund_after_payout`, `dispute_after_payout`: the creator has money they should not keep.
   Recover it in the Stripe dashboard (reverse the transfer) and note it in the audit reason. See
   [payouts.md](payouts.md).
