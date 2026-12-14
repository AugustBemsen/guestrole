# Production deploy (GR-35)

How the beta runs in production with Stripe in **test mode**. Live money is a separate, later switch:
[go-live.md](go-live.md). What Nai needs to run the beta: [beta-checklist.md](beta-checklist.md).

## Shape

| Part     | Where                                                    | Notes                                                                   |
| -------- | -------------------------------------------------------- | ----------------------------------------------------------------------- |
| Web      | Vercel, project root `apps/web`                          | `apps/web/vercel.json` builds from the monorepo root and serves the SPA |
| API      | Railway or Render, one container (`apps/api/Dockerfile`) | Health check `GET /api/health`. Start with one instance                 |
| Database | Managed Postgres 16 (the provider's, or Neon)            | Point-in-time recovery on (runbook "Backups")                           |
| Storage  | Cloudflare R2, buckets `public-assets`, `private-media`  | Set up as in [storage.md](storage.md) "Production setup"                |
| Email    | Resend, sender on a verified subdomain                   | SPF, DKIM and DMARC records below                                       |
| Payments | Stripe **test mode**, two webhook endpoints              | Below                                                                   |

Domains: the web app on the final domain (for example `guestrole.com`), the API on a subdomain of it (for example
`api.guestrole.com`). The API must share the web app's registrable domain: creator login cookies are
`SameSite=Lax`, which a browser sends to `api.guestrole.com` from `guestrole.com` but not to an unrelated domain.
Both are HTTPS only (the providers issue certificates once the DNS records point at them).

## 1. Database

1. Create a Postgres 16 database. Copy its connection string; it becomes `DATABASE_URL` on the API and the
   `PRODUCTION_DATABASE_URL` secret in GitHub (below).
2. Turn on point-in-time recovery and run the restore test in [runbook.md](runbook.md) "Backups" before the first
   pilot creator.

## 2. API service

Railway or Render, from this repository:

- Dockerfile path `apps/api/Dockerfile`, build context the repository root.
- **Turn off auto-deploy from Git.** The deploy workflow releases each commit after its migrations ran.
- Health check path `/api/health`.
- Custom domain `api.<domain>`.
- One instance runs the scheduled jobs. If you scale out, set `JOBS_ENABLED=false` on every instance but one.

### Environment

With `NODE_ENV=production` the API checks every setting at boot and **refuses to start** until all are right,
listing every problem in the deploy log (`apps/api/src/config/production-env.ts`). It never prints a value.

| Variable                                   | Production value                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `NODE_ENV`                                 | `production` (set by the Dockerfile)                                                                         |
| `DATABASE_URL`, `DATABASE_SSL`             | The database's URL, `true`                                                                                   |
| `DATABASE_MIGRATIONS_RUN`                  | `false` (set by the Dockerfile): migrations run in the deploy workflow                                       |
| `JWT_SECRET`, `GIFT_TOKEN_SECRET`          | Two different values from `openssl rand -base64 48`. Changing either signs everyone out or breaks gift links |
| `WEB_URL`                                  | `https://<domain>`                                                                                           |
| `WEB_ORIGINS`                              | `https://<domain>` (comma-separate a `www.` origin too if it serves the app)                                 |
| `STRIPE_SECRET_KEY`                        | Test-mode secret key `sk_test_…` (a restricted `rk_test_…` key works too)                                    |
| `STRIPE_WEBHOOK_SECRET`                    | Signing secret of the "Your account" endpoint                                                                |
| `STRIPE_CONNECT_WEBHOOK_SECRET`            | Signing secret of the "Connected accounts" endpoint                                                          |
| `STRIPE_LIVE_MODE`                         | `false` until go-live                                                                                        |
| `EMAIL_PROVIDER`, `RESEND_API_KEY`         | `resend`, a sending-only API key                                                                             |
| `EMAIL_FROM`                               | `GuestRole <no-reply@mail.<domain>>`                                                                         |
| `EMAIL_WEBHOOK_SECRET`                     | Signing secret of the Resend webhook                                                                         |
| `SUPPORT_EMAIL`                            | The support inbox Nai reads                                                                                  |
| `ADMIN_ALERT_EMAIL`                        | Daniel's address: failed webhooks, refunds, disputes and server errors                                       |
| `EMAIL_POLICY_GATED_ENABLED`               | `false` until the refund policy is approved (GR-18)                                                          |
| `GIFTS_ENABLED`                            | `true` (Mystery Gifting ships at launch)                                                                     |
| `S3_ENDPOINT`, `S3_REGION`                 | `https://<account>.r2.cloudflarestorage.com`, `auto`                                                         |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | An R2 token scoped to the two buckets                                                                        |
| `S3_PUBLIC_BUCKET`, `S3_PRIVATE_BUCKET`    | `public-assets`, `private-media`                                                                             |
| `PUBLIC_ASSETS_URL`                        | The public bucket's custom domain, for example `https://assets.<domain>`                                     |
| `STORAGE_CREATE_BUCKETS`                   | `false`                                                                                                      |
| `MALWARE_SCAN`, `CLAMD_HOST`, `CLAMD_PORT` | `clamd` and a reachable ClamAV daemon (private network, `StreamMaxLength 30M`), or `off` (GR-39)             |
| `RATE_LIMIT_ENABLED`, `RATE_LIMIT_STORE`   | `true`, `postgres` (the defaults)                                                                            |
| `COOKIE_SECURE`                            | Leave unset: production always sets Secure cookies                                                           |

The boot check also warns (without refusing) when `DATABASE_SSL` is off, `JOBS_ENABLED=false`, SQL logging is on or
`MALWARE_SCAN` is off. With `MALWARE_SCAN=clamd` it requires `CLAMD_HOST`.

## 3. Web app on Vercel

1. New project from this repository, root directory `apps/web`. `vercel.json` sets the install and build commands.
2. Environment variable `VITE_API_URL=https://api.<domain>` (no trailing slash, no `/api`).
3. Custom domain `<domain>`.

## 4. Stripe (test mode)

In the Stripe dashboard **in test mode** (Workbench, Webhooks), create two endpoints, both with the URL
`https://api.<domain>/api/stripe/webhook`:

| Endpoint                       | Events from        | Events                                                                                                                                                                                                                                   | Secret goes in                  |
| ------------------------------ | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Payments (GR-15, GR-24, GR-29) | Your account       | `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `charge.refund.updated`, `charge.dispute.created`, `transfer.reversed` | `STRIPE_WEBHOOK_SECRET`         |
| Creator accounts (GR-8)        | Connected accounts | `account.updated`                                                                                                                                                                                                                        | `STRIPE_CONNECT_WEBHOOK_SECRET` |

Stripe sends `account.updated` for creators' Express accounts only to a "Connected accounts" endpoint, and each
endpoint signs with its own secret; the API accepts either. Every event is processed once (`stripe_events`), and
an event from the other mode (a test event at a live endpoint) is acknowledged and ignored.

Connect settings (test mode): Express accounts, United States, branding with the GuestRole name and icon. The
onboarding and Checkout return URLs are built from `WEB_URL`. Decision record: [0001](decisions/0001-stripe-connect-charge-model.md).

## 5. Email (Resend)

1. Add the sending domain `mail.<domain>` in Resend and copy every DNS record it shows into the DNS provider,
   exactly as shown: the DKIM `TXT` record, and the `MX` and SPF `TXT` records on the subdomain it names.
2. Add DMARC on the root domain: `TXT _dmarc.<domain>` = `v=DMARC1; p=none; rua=mailto:<support inbox>`. Move to
   `p=quarantine` after two clean weeks of reports.
3. Wait until Resend shows the domain as verified.
4. Webhook to `https://api.<domain>/api/emails/webhook` with `email.delivered`, `email.bounced` and
   `email.complained`; its signing secret goes in `EMAIL_WEBHOOK_SECRET`.

## 6. GitHub deploy workflow

`.github/workflows/deploy.yml` runs after CI passes on a push to `main` (or by hand from the Actions tab):

1. Builds the API and runs the pending migrations against the production database. Migrations never run by hand
   and never from the API instances.
2. Releases that commit: Render's deploy hook with `ref=<commit>`, or `railway up`.
3. Waits until `GET /api/health/version` reports the commit, then runs the smoke check (`scripts/smoke.mjs`).

Settings, in the repository's Settings, Environments, `production` (add yourself as a required reviewer to approve
each deploy):

| Kind     | Name                      | Value                                                        |
| -------- | ------------------------- | ------------------------------------------------------------ |
| Secret   | `PRODUCTION_DATABASE_URL` | Same as the API's `DATABASE_URL`                             |
| Secret   | `RENDER_DEPLOY_HOOK_URL`  | Render only: the service's deploy hook URL                   |
| Secret   | `RAILWAY_TOKEN`           | Railway only: a project token for the production environment |
| Variable | `RAILWAY_SERVICE`         | Railway only: the service name (default `api`)               |
| Variable | `PRODUCTION_API_URL`      | `https://api.<domain>`                                       |
| Variable | `PRODUCTION_WEB_URL`      | `https://<domain>`                                           |

Then set the repository variable `DEPLOY_ENABLED=true` (Settings, Secrets and variables, Actions, Variables). Until
then the workflow does nothing.

**Migrations must be backward compatible.** The old release keeps serving while the new one starts, so a
migration adds (tables, nullable columns, indexes) and a later release removes. Rename a column in two releases.

## 7. First deploy

1. Run the workflow from the Actions tab (Deploy, Run workflow). The first run creates the whole schema.
2. Create the admin account from a machine with the production `DATABASE_URL` and `DATABASE_SSL=true` in the
   environment: `pnpm admin:create --email <admin email>` (password from stdin, see [admin.md](admin.md)).
3. Monitoring: an uptime monitor (Better Stack, UptimeRobot or the provider's) on `https://api.<domain>/api/health`
   and on `https://api.<domain>/api/health/jobs` (503 when a scheduled job stops), alerting Daniel.
4. Run the manual smoke test in [beta-checklist.md](beta-checklist.md) and record it there.
5. Put the production URL on the sprint hub in Notion.

## Smoke check

`scripts/smoke.mjs` is read-only: it creates nothing, sends no email and moves no money.

```sh
API_URL=https://api.<domain> WEB_URL=https://<domain> node scripts/smoke.mjs
```

It checks: the expected release is live and Stripe is in test mode; both URLs are HTTPS; `/api/health` is up and
`/api/health/jobs` shows jobs on and none stale; HSTS and CSP headers; CORS allows the web origin and nothing else;
both webhooks have their secrets (unsigned calls get 400, not 503); creator routes need a login and admin routes
answer 404; the web app loads.

## Scheduled jobs

All run in the API process (`JOBS_ENABLED`, on by default) and report to `GET /api/health/jobs`:

| Job                   | Runs            | Stale after |
| --------------------- | --------------- | ----------- |
| `reservation-sweeper` | every 5 min     | 20 min      |
| `email-outbox`        | every 10 s      | 20 min      |
| `project-deadlines`   | every minute    | 20 min      |
| `refunds`             | every minute    | 20 min      |
| `material-exports`    | every 10 s      | 20 min      |
| `update-deliveries`   | every 30 s      | 20 min      |
| `replacements`        | every 10 min    | 40 min      |
| `payout-eligibility`  | hourly          | 3 h         |
| `project-reminders`   | hourly          | 3 h         |
| `cleanup`             | hourly          | 3 h         |
| `earnings-notices`    | daily 09:00 UTC | 26 h        |

A job that has not run yet counts from the process start, so a fresh deploy is green.

## Rollback

Redeploy the previous release from the provider's dashboard. Migrations are additive, so the previous release
runs on the newer schema. Revert a migration (`pnpm migration:revert` with the production URL) only when a
migration itself is wrong, and only after the previous release is live again.
