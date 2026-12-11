# Architecture (GR-1)

What GuestRole runs on and how the main requests flow. Confirmed by Daniel on 9 Dec 2026; decisions and open
questions are in [decisions.md](decisions.md). Each feature's detail is in its own doc in this folder.

## Stack

| Concern         | Choice                                                                                                                                                     | Where                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Repo            | TypeScript monorepo, pnpm + Turborepo                                                                                                                      | README                                                                                      |
| API             | NestJS REST (no GraphQL). Public lists use `@dataui/crud` query filters; everything else is explicit endpoints                                             | [api-patterns.md](api-patterns.md)                                                          |
| API docs        | Bruno collection in `bruno/`, run in CI (no Swagger)                                                                                                       | `pnpm api:test`                                                                             |
| Database        | PostgreSQL 16, TypeORM 0.3, migrations only (one Baseline until the first production deploy)                                                               | [schema.md](schema.md)                                                                      |
| Web             | React (Vite), TanStack Query through hand-written hooks in `packages/queries`, Zustand for UI state only                                                   | `apps/web`                                                                                  |
| Private media   | S3-compatible object storage: Cloudflare R2 (MinIO/moto locally), two buckets, short-lived signed URLs                                                     | [storage.md](storage.md)                                                                    |
| Email           | Resend over HTTPS, React Email templates in `packages/emails`, one `email_events` row per idempotency key                                                  | [emails.md](emails.md)                                                                      |
| Payments        | Stripe Connect Express, separate charges and transfers, Stripe Checkout, verified webhooks on a raw-body route                                             | [decisions/0001](decisions/0001-stripe-connect-charge-model.md), [payments.md](payments.md) |
| Creator auth    | Email + password (argon2), 15-minute JWT access token, rotating refresh token in an httpOnly cookie                                                        | [auth.md](auth.md)                                                                          |
| Fan access      | No accounts. Signed, scoped, expiring links (`/cast/{token}`, gift claim and manage links); DB stores hashes                                               | [cast-link.md](cast-link.md), [gifts.md](gifts.md)                                          |
| Admin           | Same API under `/api/admin`, separate admin JWT audience and cookie, every action audited                                                                  | [admin.md](admin.md)                                                                        |
| Background work | `@nestjs/schedule` cron jobs in the API process (`JOBS_ENABLED`), outbox table `domain_events` for side effects                                            | [runbook.md](runbook.md)                                                                    |
| Errors and logs | `SafeLogger` redacts every log line; server errors raise an admin alert email (A-ALERT, one per route per hour); `GET /api/health/jobs` for job heartbeats | [runbook.md](runbook.md)                                                                    |
| Rate limits     | Global throttler with Postgres counters (`rate_limits`)                                                                                                    | [runbook.md](runbook.md)                                                                    |
| Hosting         | Web on Vercel; API as one container on Railway or Render; managed Postgres with point-in-time recovery                                                     | [deploy.md](deploy.md)                                                                      |
| Backups         | Provider point-in-time recovery, restore tested before go-live                                                                                             | [runbook.md](runbook.md) "Backups"                                                          |

Why REST with CRUD filters rather than GraphQL: clients still pick fields, filters, sorting and paging per
request (`?fields=…&filter=…`), there is one typed client package, and every endpoint stays a plain, cacheable,
rate-limitable HTTP route that Bruno can document and test.

Money is integer minor units (cents) with a currency, USD only at launch. Row ids are UUIDs
(`gen_random_uuid()`); public links use an 8-character base62 `short_id` for projects and the creator's slug, so no
internal id appears in a fan URL.

## Request paths

### Creator publishes (C08)

1. `GET /api/projects/:id/publish-check` lists every blocking reason (missing fields, no valid role, Stripe not
   ready, another active project, account restricted).
2. `POST /api/projects/:id/publish` locks the project row, re-runs the same checks on the server, moves Draft to
   Casting Open, and writes a `domain_events` row in the same transaction.
3. After commit the outbox job sends the creator email; the public casting page (`/{slug}/{shortId}`) is live.
   A partial unique index enforces one active project per creator.

### Fan checkout (F04 to F06)

1. The fan's draft holds the uploads (private bucket, invisible to the creator) and consents.
2. `POST /api/checkout` locks the participant, then the role and project (`FOR SHARE`), claims one available spot
   with `FOR UPDATE SKIP LOCKED`, and creates the pending order with a 30-minute reservation, all in one
   transaction. Then it creates the Stripe Checkout session (server price, `expires_at` = reservation).
3. The fan pays on Stripe's hosted page. The success redirect shows "pending"; it confirms nothing.
4. The webhook (next path) marks the order paid. A sweeper job releases expired reservations.

### Stripe webhook

1. `POST /api/stripe/webhook` reads the raw body and verifies the signature against each configured secret
   (platform and Connect endpoints). Events from the other mode (test vs live) are ignored.
2. The event id is recorded first (`stripe_events`), so a replay is a no-op.
3. `checkout.session.completed` marks the order paid and the spot sold, links the participant, and emits
   `order.paid`; a late payment for a spot already gone is refunded in full. `checkout.session.expired`,
   `charge.refunded`, disputes and `account.updated` (creator readiness) are handled the same way.
4. Emails go out after commit through the outbox, one per idempotency key.

### Signed media download

1. The creator asks `GET /api/projects/:projectId/materials/:materialId/download` (or starts a ZIP export). The
   service loads the material with its participant, order and consent, and `canDownload` checks that the
   creator owns the project, the order is paid and not refunded, consent exists, access isn't revoked (cancel) and
   the file is verified.
2. The API answers `{ url, expiresAt }`: a signed GET on the private bucket that lasts 5 minutes (exports: a
   15-minute link, the file deleted after 24 hours). Object keys are never sent to clients.

## Not built here

Automated creator payouts (GR-40) wait on the payout-timing decision (GR-18); until then transfers are recorded
by an admin (GR-32). Malware scanning of uploads is after beta (GR-39).
