# Email catalogue (GR-27)

Every email in the Email Reference (onboarding pack, 06 Dec draft), mapped to its trigger, template and idempotency
key. Templates live in `packages/emails` (one snapshot test each); every send goes through `EmailService.send`,
which writes one `email_events` row per key (template, `template_version`, recipient hash, status, attempts, last
error) before sending, so a retried trigger never sends twice. Most triggers are domain events consumed by
`EmailOutboxJob` after their transaction commits; jobs send directly with deterministic keys.

**Support address (GR-33).** Every email is sent from `EMAIL_FROM` with `Reply-To: SUPPORT_EMAIL`, and the shared
layout's footer prints "Questions? Write to {SUPPORT_EMAIL} or reply to this email." (`renderEmail(id, data,
{ supportEmail })`; a test renders every template with it).

**Fans have no accounts** (team rule, 9 Dec). Every email to a cast member or gift recipient about an order carries
their secure casting link (`/cast/{token}`, GR-53). No fan email mentions logging in, an account, a password or a
dashboard (checked by a test over every F/G/P/X template). Mystery gift recipients never see the role name or role
artwork. A gift buyer never gets the recipient's casting link.

Status: **built** (template and trigger), **gated** (template built, `EmailService` records it as `suppressed`
and sends nothing until `EMAIL_POLICY_GATED_ENABLED=true`, after the GR-18 policy decisions), **later** (owned by a
named ticket), **deferred** (not in the beta; how it is handled instead).

## Fans: purchase and access

| ID  | Trigger                                                   | Template              | Key                              | Status   |
| --- | --------------------------------------------------------- | --------------------- | -------------------------------- | -------- |
| F01 | `order.paid` (verified webhook, GR-15)                    | `CastConfirmed`       | `order:{orderId}:F01`            | built    |
| F02 | `order.payment_processing` (delayed payment method)       | `ConfirmingPayment`   | `order:{orderId}:F02`            | built    |
| F03 | `order.payment_not_completed` (session expired or failed) | `PaymentNotCompleted` | `order:{orderId}:F03`            | built    |
| F04 | `participant.cast_link_requested` (resend form, GR-53)    | `CastLink`            | `participant:{id}:F04:{eventId}` | built    |
| F05 | Support request received                                  | —                     | —                                | deferred |
| F06 | Support reply                                             | —                     | —                                | deferred |
| F07 | Materials confirmed                                       | merged into F01       | —                                | built    |
| F08 | `participant.material_rejected` (malware scan, GR-39)     | `FileRejected`        | `material:{materialId}:F08`      | built    |

- F02 and F03 come before the fan is in the cast, so they link to the order status page and the casting page
  instead of a cast link. F03 carries no cast link on purpose: the fan did not get the spot.
- F08 goes only to a cast member with a paid order; a fan still before checkout sees the slot marked `rejected` on
  the page instead. It never names the role (it is a recipient template) and the slot label is checked at send.
- F04 replaces the earlier `F-LINK` id. It names the role, except for a gift recipient.
- F05 and F06: support runs from the support inbox for the beta, and replies are plain email. A case system with
  these templates is after beta.
- F07: the selfie and consent are required before checkout (team decision, 9 Dec), so F01 already confirms the
  materials, as the reference allows. Replacement submissions get P03.

## Gifts (GR-29, GR-30, GR-31)

| ID  | Trigger                                    | Template           | Key                                                        | Status      |
| --- | ------------------------------------------ | ------------------ | ---------------------------------------------------------- | ----------- |
| G01 | Gift purchased (buyer)                     | `GiftReady`        | `order:{id}:G01`, resend `order:{id}:G01:resend:{eventId}` | built       |
| G02 | Gift claimed (buyer)                       | `GiftClaimed`      | `order:{id}:G02`                                           | built       |
| G03 | Gift not claimed yet (buyer)               | `GiftWaiting`      | —                                                          | gated       |
| G04 | Gift declined (buyer)                      | —                  | —                                                          | later GR-30 |
| G05 | Gift claim window ended (buyer)            | `GiftExpired`      | —                                                          | gated       |
| G06 | Recipient verifies their email             | `GiftVerifyEmail`  | `gift-claim:{verificationId}:G06`                          | built       |
| G07 | Recipient's materials and consent complete | `GiftReadyForCast` | `order:{id}:G07`                                           | built       |
| G08 | Recipient's materials still missing        | —                  | —                                                          | later GR-30 |
| G09 | Gift link no longer valid                  | —                  | —                                                          | later GR-30 |
| G10 | Replacement gift link                      | `GiftLinkReissued` | `order:{id}:G10:{tokenVersion}`                            | built       |

The gift tickets add their templates, triggers and keys to this table. G02 goes out when the recipient verifies
their email (its copy says "we'll guide them through their participation requirements"), not when they submit.
Mystery secrecy (GR-31): `RECIPIENT_TEMPLATE_IDS` lists what a gift recipient can receive, and none of those
templates takes a role name. Creator text in P01, P05/P06 and P07 is checked at send time; a match is suppressed with
an A-ALERT `mystery_leak`. G06 is sent directly, not through the outbox, because the code exists only in memory. On submit the creator also
gets C-E07 (key `order:{id}:C-E07:gift-submitted`). G03 and G05 depend on the expiry and
reminder policy, so their triggers are wired once GR-18 decides it.

## Production and release

| ID  | Trigger                                                                  | Template                 | Key                                       | Status |
| --- | ------------------------------------------------------------------------ | ------------------------ | ----------------------------------------- | ------ |
| P01 | `participant.replacement_requested` (GR-21)                              | `ReplacementRequested`   | `replacement:{requestId}:P01`             | built  |
| P02 | `participant.replacement_reminder` (day 3)                               | `ReplacementReminder`    | `replacement:{requestId}:P02`             | built  |
| P03 | `participant.replacement_fulfilled`                                      | `ReplacementReceived`    | `replacement:{requestId}:P03`             | built  |
| P04 | `project.casting_finished` (GR-23)                                       | `InProduction`           | `order:{orderId}:P04`                     | built  |
| P05 | Cast update to everyone (`update-deliveries` job, GR-22)                 | `CastUpdate`             | `update:{updateId}:{participantId}`       | built  |
| P06 | Cast update to one cast member                                           | `PersonalUpdate`         | `update:{updateId}:{participantId}`       | built  |
| P07 | `project.estimate_changed`: the release estimate of a live project moved | `ReleaseEstimateChanged` | `estimate:{changeId}:P07:{participantId}` | built  |
| P08 | Release delayed                                                          | `ProductionDelay`        | —                                         | gated  |
| P09 | `project.released` (GR-25)                                               | `CastReleased`           | `release:{projectId}:P09:{participantId}` | built  |
| P10 | `project.released`, to the buyer of each claimed gift                    | `GiftReleased`           | `release:{projectId}:P10:{orderId}`       | built  |

P07 is new in GR-27. The release estimate can move while casting is open and in production (CM06,
`POST /projects/:id/release-estimate`, or `PATCH /projects/:id` with `estimateChangeReason`); the note is required
since GR-36 and kept in `release_estimate_changes`. The key carries the change id, so moving back to an earlier
month sends again. Only the latest change is emailed: one superseded before the outbox ran is skipped.

## Issues, refunds and cancellations

| ID  | Trigger                                                                  | Template               | Key                   | Status |
| --- | ------------------------------------------------------------------------ | ---------------------- | --------------------- | ------ |
| X01 | Release window exceeded                                                  | `DelayOptions`         | —                     | gated  |
| X02 | Post-release review                                                      | `AppearanceReview`     | —                     | gated  |
| X03 | Issue report received                                                    | `IssueReceived`        | —                     | gated  |
| X04 | Issue resolved                                                           | `IssueResolved`        | —                     | gated  |
| X05 | `project.cancelled`, to each cast member and claimed gift recipient      | `ProjectCancelled`     | `order:{orderId}:X05` | built  |
| X06 | `project.cancelled`, to each gift buyer                                  | `GiftProjectCancelled` | `order:{orderId}:X06` | built  |
| X07 | `order.refund_initiated` (refund created on Stripe, GR-24)               | `RefundInitiated`      | `order:{orderId}:X07` | built  |
| X08 | `order.refund_confirmed` (`charge.refunded`)                             | `RefundConfirmed`      | `order:{orderId}:X08` | built  |
| X09 | `order.refund_failed` (Stripe refused it, or the job ran out of retries) | `RefundIssue`          | `order:{orderId}:X09` | built  |

X07, X08 and X09 include the cast link only when the buyer is the cast member: never for a gift buyer or a late
payment.

## Creator and account

| ID    | Trigger                                                                                 | Template                   | Key                                                                  | Status   |
| ----- | --------------------------------------------------------------------------------------- | -------------------------- | -------------------------------------------------------------------- | -------- |
| C-E01 | Register; resend; change of email (to the new address)                                  | `VerifyEmail`              | `user:{id}:C-E01:{tokenHash}` (`:change:` for a change)              | built    |
| C-E02 | Forgot password                                                                         | `ResetPassword`            | `user:{id}:C-E02:{tokenHash}`                                        | built    |
| C-E03 | Password reset or changed; email changed (to the old address)                           | `AccountChanged`           | `user:{id}:C-E03:{password:{sessionVersion} or email:{tokenHash}}`   | built    |
| C-E04 | Email verified (welcome)                                                                | `Welcome`                  | `creator:{id}:C-E04`                                                 | built    |
| C-E05 | Stripe needs action (`account.updated`), at most once a day                             | `StripeActionRequired`     | `creator:{id}:C-E05:{time}`                                          | built    |
| C-E06 | `project.published` (live); `order.paid` (sold)                                         | `CastingUpdate`            | `project:{id}:C-E06:live`, `order:{id}:C-E06:sold`                   | built    |
| C-E07 | `participant.materials_updated` (one per cast member per window); replacements received | `MaterialsUpdated`         | `participant:{id}:C-E07:{window}`, `replacement:{id}:C-E07`          | built    |
| C-E08 | `project-reminders` job, 24 h before `closes_at`; `project.casting_finished`            | `CastingClosedOrClosing`   | `project:{id}:C-E08:closing:{closesAt}`, `project:{id}:C-E08:closed` | built    |
| C-E09 | `project-reminders` job: every 30 days in production without a Cast Update              | `ProductionReminder`       | `project:{id}:C-E09:{since}:{n}`                                     | built    |
| C-E10 | `project.released`                                                                      | `ProjectReleasedCreator`   | `release:{projectId}:C-E10`                                          | built    |
| C-E11 | Issue needs the creator's response                                                      | —                          | —                                                                    | deferred |
| C-E12 | `project.cancelled`                                                                     | `ProjectCancelledCreator`  | `project:{id}:C-E12:cancelled`                                       | built    |
| C-E13 | `earnings-notices` job, daily: orders that became eligible or paid                      | `EarningsUpdate`           | `earnings:{creatorId}:{hash}`                                        | built    |
| C-E14 | `project.estimate_changed`: confirmation to the creator, every change (Nai, 11 Dec)     | `ReleaseEstimateConfirmed` | `estimate:{changeId}:C-E14`                                          | built    |

- C-E09: `since` is the later of casting close and the last sent Cast Update, so an update restarts the count.
- C-E10 covers the release only. The creator changes the estimate themselves, so no email confirms it to them.
- C-E11: no issue system in the beta (X03 is gated). Support emails the creator directly.

## Internal

| ID      | Trigger                                                           | Template                 | Key                             | Status |
| ------- | ----------------------------------------------------------------- | ------------------------ | ------------------------------- | ------ |
| A-DEL   | Account deletion request (C11, GR-26), to support                 | `AccountDeletionRequest` | `user:{id}:A-DEL:{requestedAt}` | built  |
| A-ALERT | Admin alert, to `ADMIN_ALERT_EMAIL` (defaults to `SUPPORT_EMAIL`) | `AdminAlert`             | `alert:{kind}:{ref}`            | built  |

Admin alerts (`EmailService.alert`) send one email per incident and log an `ALERT` line. They carry IDs and
technical messages only, never personal data:

| Kind                   | When                                                                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `webhook_failed`       | A Stripe webhook handler threw (Stripe retries; one alert per event ID)                                                                               |
| `email_failed`         | An email failed after every attempt (an alert email that fails is only logged)                                                                        |
| `outbox_failed`        | An outbox event failed 5 times. After 20 failures it is left with its `last_error`                                                                    |
| `refund_failed`        | A refund failed (with X09 to the buyer)                                                                                                               |
| `dispute_opened`       | `charge.dispute.created`                                                                                                                              |
| `mystery_leak`         | Creator text in an email to a gift recipient named their role; that email was not sent (GR-31)                                                        |
| `server_error`         | The API answered a 5xx; one per route and error type per hour, route pattern only (GR-34)                                                             |
| `fee_read_failed`      | Stripe fees for a paid order could not be read; the ledger shows the fee as pending (GR-34)                                                           |
| `late_payment`         | A payment arrived after the spot was gone; the refund job returns it automatically                                                                    |
| `malware_found`        | The malware scan rejected an upload; the file is deleted and the fan asked again (GR-39)                                                              |
| `scan_failed`          | A file is still unscanned after 5 tries (clamd down?); at most one alert an hour (GR-39)                                                              |
| `payout_failed`        | A creator payout transfer was refused or failed 5 times; its orders are `held` (GR-40). Also when partial refunds leave a creator's net at or below 0 |
| `transfer_reversed`    | `transfer.reversed` on a payout transfer (GR-40)                                                                                                      |
| `refund_after_payout`  | An admin refunded an order whose earnings were already paid out; recover from the creator by hand (GR-40)                                             |
| `dispute_after_payout` | A dispute opened on an order in a creator payout (GR-40)                                                                                              |

Overdue fulfilment and unsafe content alerts belong to the admin console (GR-32 onwards); stale jobs are already
reported by `GET /api/health/jobs`.

## Reliability

- Each outbox event runs in its own savepoint, so one failing handler never aborts the rest of the batch. A failure
  increments `domain_events.attempts` and stores `last_error`.
- Cast links in emails are issued outside the event's transaction, so a link that was emailed stays valid even if
  the rest of the handler rolls back and retries.
- Final branded design and the sender domain are outside this ticket (before live money).
