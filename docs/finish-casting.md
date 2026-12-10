# Finish casting (GR-23)

A live project leaves `casting_open` for `in_production` in two ways, both through the same close:

- The creator presses **Finish casting** (CM03): `GET /api/projects/:id/finish-casting` for the counts, then
  `POST /api/projects/:id/finish-casting` to confirm.
- The deadline job, every minute, for every project whose `closes_at` has passed.

The close is one lifecycle transition (GR-5). It locks the project, so a creator click and the job at the same time
produce one transition, one `project.casting_finished` event and one set of emails. Calling it again on a project
already in production is a no-op that answers 200.

## What happens at close

| Item                              | Outcome                                                                                                                       |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Paid spots                        | Stay sold. The cast moves into production.                                                                                    |
| Pending checkouts (fan on Stripe) | Order marked expired, spot freed, Stripe session expired (best effort).                                                       |
| Payment that lands after close    | Takes the GR-15 late path: refunded, never sold.                                                                              |
| Unclaimed gifts                   | Stay outstanding into production (claiming still works).                                                                      |
| Incomplete materials              | Stay outstanding; the creator sees them on Materials.                                                                         |
| Checkout after `closes_at`        | 409 `project_closed`, even before the job runs. A fan returning to an open session gets the same 409 and their spot is freed. |

Checkout locks the project `FOR SHARE` before it checks the deadline, and the close takes it `FOR UPDATE`, so no
reservation can slip in while casting closes.

## Emails

- **C-E08** to the creator, once per project: spots sold of total, plus what is still outstanding (materials, gifts).
- **P04** to every paid cast member, once per order, with a fresh `/cast/{token}` link. A gift gets P04 only once its
  recipient has claimed it, and only at the recipient's address; never the gift buyer.

Both are sent by the email outbox from the event, idempotent by key (`project:{id}:C-E08:closed`, `order:{id}:P04`).

## Job heartbeat and alerting

The deadline job records a heartbeat in `job_heartbeats` (`last_run_at`, `last_ok_at`, `last_error`) on every run.

- `GET /api/health/jobs` answers 503 when a monitored job has had no successful run for its threshold
  (`project-deadlines`: 20 minutes). Point the uptime monitor at it. A job that never ran counts from process start,
  so a fresh deploy is not stale. Instances with `JOBS_ENABLED=false` answer 200 with `enabled: false`.
- A watchdog logs `ALERT job <name> ...` every 5 minutes while a job is stale.

## Errors

| Status | `error`             | When                         |
| ------ | ------------------- | ---------------------------- |
| 404    |                     | Not the creator's project    |
| 409    | `project_not_live`  | The project is still a draft |
| 409    | `InvalidTransition` | Released or cancelled        |

## Web

`useFinishCastingPreview(projectId)` for the CM03 modal and `useFinishCasting(projectId)` for its confirm button
(`@guestrole/queries`). Both live under the project's query key; the mutation refreshes the project, roles and Home.
