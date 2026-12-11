# Projects history, earnings and settings (GR-26)

Studio screens C09 (Projects), C10 (Earnings) and C11 (Settings). API only; the screens use the hooks in
`@guestrole/queries` (`useProjects`, `useEarnings`, `useEarningsOrders`, `useChangeEmail`, `useConfirmEmailChange`,
`useChangePassword`, `useAccountDeletion`, `useRequestAccountDeletion`).

## C09 Projects

`GET /projects`: every project of the signed-in creator, newest first, with `readOnly` (released and cancelled) and
`stats`: live roles, total spots, paid spots (late payments excluded) and ledger totals per currency.

## C10 Earnings ledger

`apps/api/src/modules/earnings/ledger.ts` is pure integer-cent math over orders and their refund rows. Every order
that took money is in exactly one state, and for each one

    net = gross − commission − fees − refunds − disputes

| State       | When                                  | Commission | Fee    | Net                      |
| ----------- | ------------------------------------- | ---------- | ------ | ------------------------ |
| `earning`   | paid, no refund                       | 10%        | actual | gross − commission − fee |
| `refunding` | a refund is pending or requested      | 0          | 0      | 0                        |
| `refunded`  | refund confirmed by `charge.refunded` | 0          | 0      | 0                        |
| `disputed`  | `charge.dispute.created`              | 0          | 0      | 0                        |

Refunds are always of the whole order (GR-24) and the platform absorbs the Stripe fee, so the creator's net on a
refunded order is 0. A disputed order earns nothing while Stripe holds the money. Late payments owed back
(`needs_refund`) were never the creator's sale and are not in the ledger. The fee is the actual one from the
balance transaction (GR-15); until it is read it counts as 0 and the line has `feePending`.

Earning orders sit in a payout bucket from `orders.payout_status`: `pending` (until release + review window,
GR-25), `eligible`, `paid` or `held`. pending + eligible + paid + held = net.

- `GET /creators/me/earnings`: totals per currency, per project, and recorded payouts. `payoutMode` is
  `automatic` when `PAYOUTS_AUTOMATIC=true` (GR-40, [payouts.md](payouts.md)), else `manual`. No withdraw button.
- `GET /creators/me/earnings/orders?projectId=&limit=&offset=`: the per-order table (date, role and spot, gross,
  fee, net, state). No fan names or emails.

### Manual payouts

With `PAYOUTS_AUTOMATIC=false` (and as a fallback) an admin transfers on Stripe by hand and records it with
`PayoutsService.record({ adminUserId, creatorId, orderIds, stripeTransferId?, status? })` (admin screens: GR-32).
Only eligible earning orders of that creator, in one currency, with a known fee, and not in another payout; the
amount is their net, so the payout always matches the ledger. `markPaid` sets the payout and its orders to `paid`.
Table `payouts(id, creator_id, stripe_transfer_id, amount_cents, currency, order_ids, status, created_by)`.

### C-E13 earnings email

`EarningsNoticeJob` (daily 9 AM, heartbeat `earnings-notices`) sends each creator one email about orders that
became eligible or paid since the last one, with amounts per currency. `orders.payout_notified_status` remembers
what was told; the key `earnings:{creatorId}:{hash of order ids and states}` makes a rerun a no-op.

### Reconcile with Stripe

    pnpm ledger:reconcile --project <project id or short id>

Read only. For every order of the project with a payment intent (late payments included) it reads the Stripe
charge (`StripeGateway.retrieveChargeSummary`) and compares the captured amount, currency, refunded amount, actual
fee and dispute flag. It prints DB and Stripe totals and each difference, and exits 1 when there is any. Needs
`STRIPE_SECRET_KEY` (test mode outside production) and the database settings in the repo-root `.env`.

Expected short-lived differences: a refund Stripe has made but whose `charge.refunded` webhook hasn't arrived, and a
fee Stripe hasn't settled yet. A won dispute is not handled yet (the order stays `disputed`); admin tools (GR-32)
own that.

## C11 Settings

- Profile: GR-7 endpoints. Stripe status and Express dashboard link: GR-8 (`/stripe/connect`).
- `POST /auth/email { newEmail, password }`: 422 `wrong_password` or `same_email`, 409 `email_taken`. Sends C-E01
  to the new address with `/auth/email/confirm?token=` (24 hours). The login email only changes when that link is
  used: `POST /auth/email/confirm { token }` switches it, marks it verified and sends C-E03 to the old address;
  410 `link_expired` when used or expired.
- `POST /auth/password { currentPassword, newPassword }`: 422 `wrong_password`. Ends every session (session
  version bump, refresh tokens revoked), returns a new session with cookies, sends C-E03.
- `GET /creators/me/account/deletion` and `POST` (Q11 default): 409 `deletion_blocked` with `blockers`
  (`active_project`: casting open or in production; `refunds_in_progress`; `open_disputes`). Otherwise
  `users.deletion_requested_at` is set once and support gets A-DEL; support deletes the account by hand.
