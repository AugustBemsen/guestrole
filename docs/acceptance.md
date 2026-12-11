# Acceptance checklist (GR-34)

Every check from Build Reference section 06 ("What working means"), with the tests that prove it. Status is
**Pass** (an automated test covers it and passes), **Manual** (needs a person: Stripe test mode, a browser, the
hosting provider) or **Known issue** (not met yet, with the ticket that closes it).

Test files are in `apps/api/test/`. Run them with `pnpm test:e2e` (Postgres and S3 up) and `pnpm api:test` for
the Bruno collection. "Web" items depend on the web and studio apps, which are not built in the API PRs.

## Creator

| Check                                    | Status | Proof                                                                                                                                             |
| ---------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Register, verify, reset                  | Pass   | `auth.e2e-spec.ts`: registers, verifies the email, logs in; rejects an expired verification link; resets the password once and ends every session |
| Unique URL                               | Pass   | `auth.e2e-spec.ts` unique public slug; `profile.e2e-spec.ts` slug availability, race for the same slug, old slugs                                 |
| Draft and publish with Stripe readiness  | Pass   | `projects.e2e-spec.ts` publish check and publish; `connect.e2e-spec.ts` readiness unlocks publishing                                              |
| One active project                       | Pass   | `schema.e2e-spec.ts`, `lifecycle.e2e-spec.ts` never two active projects, `projects.e2e-spec.ts` two tabs creating at once                         |
| Unsold editable, purchased locked        | Pass   | `roles.e2e-spec.ts` locked role refuses every change; `harness/race-last-spot.e2e-spec.ts` edit races a reservation                               |
| Correct lifecycle and historical archive | Pass   | `lifecycle.e2e-spec.ts`; `earnings-settings.e2e-spec.ts` released and cancelled projects read only                                                |

## Inventory and payments

| Check                                                         | Status | Proof                                                                                                                                                                                          |
| ------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two buyers, last spot: only one buys                          | Pass   | `checkout.e2e-spec.ts` last spot to exactly one of 20 concurrent buyers; `harness/race-last-spot.e2e-spec.ts`                                                                                  |
| Webhook retries: no duplicate orders, fees or emails          | Pass   | `webhook.e2e-spec.ts` paid session delivered 3 times; `harness/webhook-replay.e2e-spec.ts` 5 concurrent replays, a whole day in random order                                                   |
| Late payment and refund reconcile                             | Pass   | `webhook.e2e-spec.ts` late payment refunded, never overselling; `earnings-settings.e2e-spec.ts` reconcile with Stripe                                                                          |
| Payment failure grants no access                              | Pass   | `webhook.e2e-spec.ts` expired session releases the spot; `cast.e2e-spec.ts` a link for someone who never paid shows nothing; `media.e2e-spec.ts` creator denied until paid                     |
| Expired links                                                 | Pass   | `auth.e2e-spec.ts` expired verification; `cast.e2e-spec.ts` unknown, revoked and ended links; `gift-claim.e2e-spec.ts` expired, revoked, cancelled; `replacements.e2e-spec.ts` expired request |
| Manual run in Stripe test mode, two browsers on the last spot | Manual | Needs Stripe test keys and the web app. Steps: `docs/runbook.md` "Acceptance run"                                                                                                              |

## Personal fan

| Check                                                | Status | Proof                                                                                                                                                                                          |
| ---------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required photos, custom extras and consent validated | Pass   | `participants.e2e-spec.ts` uploads only into role slots, consent without 18+ refused, complete with the selfie and consent. Team decision 9 Dec: only the selfie is required (not five photos) |
| Checkout success creates a paid cast record          | Pass   | `webhook.e2e-spec.ts` one paid cast record                                                                                                                                                     |
| Confirmation and casting pass                        | Pass   | `cast.e2e-spec.ts` F01 carries a working casting link                                                                                                                                          |
| Replacement without re-uploading unaffected files    | Pass   | `replacements.e2e-spec.ts` fan flow: only requested slots                                                                                                                                      |

## Gift

| Check                                         | Status | Proof                                                                                                   |
| --------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| Buyer pays once                               | Pass   | `gifts.e2e-spec.ts` pays once with no materials                                                         |
| Claim is single use and verified              | Pass   | `gift-claim.e2e-spec.ts` claims once with the emailed code, two devices verifying at once, code lockout |
| No recipient payment                          | Pass   | `gift-claim.e2e-spec.ts` consent without refund policy; no checkout on the gift path                    |
| Mystery role hidden unless needed for consent | Pass   | `mystery-secrecy.e2e-spec.ts` sentinel journey; `gift-claim.e2e-spec.ts` F08 never shows the role       |
| Buyer cannot access recipient media           | Pass   | `gifts.e2e-spec.ts` F07 never shows the recipient's email or media                                      |
| Expired or reissued links handled safely      | Pass   | `gift-claim.e2e-spec.ts` F08 states; `admin.e2e-spec.ts` reissued gift links                            |

## Materials and updates

| Check                                    | Status | Proof                                                                                                  |
| ---------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------ |
| Creator sees only own authorised records | Pass   | `materials-view.e2e-spec.ts` only paid consented cast, other creators see nothing; `media.e2e-spec.ts` |
| Individual and ZIP downloads             | Pass   | `materials-view.e2e-spec.ts` one file, ZIP per project and role                                        |
| Replacements scoped correctly            | Pass   | `replacements.e2e-spec.ts` another fan cannot read or answer                                           |
| Recipients by stable role and spot       | Pass   | `cast-updates.e2e-spec.ts` audience picker, selected spots                                             |
| No public updates                        | Pass   | `cast-updates.e2e-spec.ts` updates reach only the chosen paid cast                                     |
| Email retry and delivery state tracked   | Pass   | `emails.e2e-spec.ts` retries, delivery status webhook; `cast-updates.e2e-spec.ts` retry with backoff   |

## Release and cancellation

| Check                                                 | Status             | Proof                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Close sales without losing commitments                | Pass               | `finish-casting.e2e-spec.ts`                                                                                                                                                                                                                                                                              |
| Release only when conditions are met                  | Pass               | `release-project.e2e-spec.ts` refuses a project not in production                                                                                                                                                                                                                                         |
| Eligible cast receives a working link                 | Pass               | `release-project.e2e-spec.ts` P09 to eligible cast                                                                                                                                                                                                                                                        |
| Cancellation triggers refunds and support             | Pass               | `cancel-project.e2e-spec.ts`                                                                                                                                                                                                                                                                              |
| Ledger agrees with Stripe                             | Pass               | `earnings-settings.e2e-spec.ts` reconcile; `pnpm ledger:reconcile --project`                                                                                                                                                                                                                              |
| Creators paid automatically after review, never twice | Pass, setup needed | `creator-payouts.e2e-spec.ts`: one transfer per creator and currency at the ledger net, reruns and racing runners pay once, a lost response is found by transfer group, refused transfers hold orders and alert, admin pause/hold/retry. Turn on with `PAYOUTS_AUTOMATIC=true` ([payouts.md](payouts.md)) |

## Security and usability

| Check                                                                   | Status             | Proof                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rate limits                                                             | Pass               | Every route has a limit (100 a minute per IP and route); tighter on login (10 per 15 min per IP and email), register, verify resend, forgot password, slug check, draft creation, checkout, claim start and verify, every upload URL. Counters in Postgres. `hardening.e2e-spec.ts`, `auth.e2e-spec.ts` |
| Security headers and cookies                                            | Pass               | `hardening.e2e-spec.ts` CSP `default-src 'none'; frame-ancestors 'none'`, HSTS 1 year, `Referrer-Policy: strict-origin`. Cookies httpOnly, Secure behind HTTPS (`COOKIE_SECURE`), SameSite Lax (admin: Strict)                                                                                          |
| Expired and forbidden links                                             | Pass               | see Expired links above; `admin.e2e-spec.ts` 404 for non-admins                                                                                                                                                                                                                                         |
| File limits                                                             | Pass               | `media.e2e-spec.ts` type, size and magic bytes enforced                                                                                                                                                                                                                                                 |
| Abandoned uploads removed (Q13: 7 days)                                 | Pass               | `hardening.e2e-spec.ts` cleanup job: unpaid drafts idle 7 days lose files, name and email; paid, paying and recent fans untouched                                                                                                                                                                       |
| Export cleanup (24 hours)                                               | Pass               | `materials-view.e2e-spec.ts` ZIP deleted after 24 hours                                                                                                                                                                                                                                                 |
| Logging without sensitive data                                          | Pass               | Every log line goes through `SafeLogger` (emails, object keys, tokens removed): `safe-logger.spec.ts`; code review of every log call (GR-34 PR); alerts carry IDs only                                                                                                                                  |
| Audit trail                                                             | Pass               | `admin.e2e-spec.ts` one audit row per action, logged views                                                                                                                                                                                                                                              |
| Error alerts to Daniel                                                  | Pass, setup needed | A-ALERT to `ADMIN_ALERT_EMAIL` for server errors (`hardening.e2e-spec.ts`), webhook failures (`email-catalogue.e2e-spec.ts`), refunds and disputes; stale jobs answer 503 on `GET /api/health/jobs` for an uptime monitor. Set `ADMIN_ALERT_EMAIL` to Daniel's address in production                    |
| Production deploy, test mode, smoke check                               | Manual             | `deploy.yml` runs migrations, releases, then `scripts/smoke.mjs`; the boot check (`production-env.spec.ts`) refuses a misconfigured or live-key production. Manual run: `docs/beta-checklist.md`                                                                                                        |
| Backups and a tested restore                                            | Manual             | Enable point-in-time recovery on the Postgres provider and restore once to a scratch DB: `docs/runbook.md` "Backups"                                                                                                                                                                                    |
| Mobile layouts at 375 px, Lighthouse accessibility 90+ on F01, F03, F04 | Known issue        | Web screens are not built yet (web tickets)                                                                                                                                                                                                                                                             |
| Malware checks                                                          | Known issue        | Out of scope for the beta (before public launch). Uploads are type-sniffed and size-limited, private, and only served through short signed URLs                                                                                                                                                         |
