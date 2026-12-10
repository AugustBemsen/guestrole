# Cancel project and delete draft (GR-24)

## Delete a draft (CM07)

`DELETE /api/projects/:id`. Drafts only: anything published answers 409 `InvalidTransition`. The project and its roles
are soft deleted and their artwork files deleted from the public bucket (after commit, best effort). Drafts never
have orders.

## Cancel a live project (CM05)

1. `GET /api/projects/:id/cancel`: paid orders and gifts that will be refunded, fans on Stripe now, refund total per
   currency, and the title to type.
2. `POST /api/projects/:id/cancel` with `{ "confirmTitle": "..." }`. The title is compared ignoring case, surrounding
   and repeated spaces. Allowed from `casting_open` and `in_production`; a draft answers 409 `project_is_draft`,
   a released project 409 `InvalidTransition`. Calling it again on a cancelled project is a no-op.

In the lifecycle transaction (project locked `FOR UPDATE`):

| What              | Outcome                                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Project           | `cancelled`, `cancelled_at` set. Terminal; the creator can create a new project.                                                             |
| Pending checkouts | Order expired, spot freed; the Stripe session is expired after commit.                                                                       |
| Paid orders       | A `refunds` row each (deleted roles included). Late payments already have their own.                                                         |
| Disputed orders   | No refund: the dispute settles the money. The fan still gets X05.                                                                            |
| Materials         | `access_state = revoked`: the creator can no longer download them, the fan still can. Files stay until the retention rule (not decided yet). |
| Records           | Orders, participants, consents and materials are kept.                                                                                       |

### Refund amount (Q9)

`CANCELLATION_REFUND` in `packages/shared/src/config.ts`. Default `full`: the fan gets back everything they paid and
the platform absorbs the Stripe fee. `net_of_stripe_fee` keeps the known Stripe fee. A late payment is always
refunded in full.

## Refunds

Table `refunds`: one row per order (`order_id` unique), `amount_cents`, `currency`, `target_refunded_cents`, `reason`
(`project_cancelled`, `late_payment`), `status`, `stripe_refund_id`, `attempts`, `next_attempt_at`, `last_error`.

| Status      | Meaning                                                                                                                       |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `pending`   | Waiting for the refund job (created in the same transaction as its cause).                                                    |
| `requested` | Stripe accepted it. X07 sent.                                                                                                 |
| `succeeded` | Stripe's `charge.refunded` brought the charge's refunded total to `target_refunded_cents`. X08 sent; the order is `refunded`. |
| `failed`    | Stripe refused it after every retry, or `charge.refund.updated` reported it failed. ALERT log for an admin.                   |

The refund job runs every minute (heartbeat `refunds`, alert after 20 minutes) and right after a cancel for the
first 10 orders. Rows are claimed with `FOR UPDATE SKIP LOCKED` and leased for 5 minutes, and every Stripe call uses
idempotency key `refund:{orderId}`, so neither two workers nor a retry can refund twice. Failures back off 1, 2, 4 …
minutes (at most an hour) for `REFUND_MAX_ATTEMPTS` (8) attempts. A Stripe `charge_already_refunded` answer counts as
requested; the webhook confirms it.

Late payments (GR-15) now go through the same table and job.

## Emails

| Email | To                                                  | Key                            |
| ----- | --------------------------------------------------- | ------------------------------ |
| C-E12 | Creator, with the number of refunds and totals      | `project:{id}:C-E12:cancelled` |
| X05   | Each personal cast member, with their refund amount | `order:{id}:X05`               |
| X06   | Each gift buyer, with their refund amount           | `order:{id}:X06`               |
| X05   | A gift recipient who claimed, without any amount    | `order:{id}:X05`               |
| X07   | The payer, when the refund is created on Stripe     | `order:{id}:X07`               |
| X08   | The payer, when Stripe confirms it                  | `order:{id}:X08`               |

An unclaimed gift's recipient is not emailed. A fan who never paid gets nothing about the cancel.

## Fan and creator views

- F06 order status answers `refunding` while a refund is pending or requested, then `refunded`.
- The cast page (F01, GR-53) returns `project.status = cancelled`; materials can no longer change.
- Creator Home drops the cancelled project (GR-10); C09 history lists it (GR-26).

## Web

`useCancelProjectPreview(projectId)` and `useCancelProject(projectId)` for CM05, `useDeleteDraft()` for CM07
(`@guestrole/queries`).
