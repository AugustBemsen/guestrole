# Stripe webhook and order status (GR-15)

`POST /api/stripe/webhook` checks the signature on the raw body with `STRIPE_WEBHOOK_SECRET` (400 if invalid,
503 if the secret is not set). The event ID is inserted into `stripe_events` first, in the same transaction as
its effects: a repeated event returns 200 `{ duplicate: true }` and changes nothing; a failure rolls both back and
returns 500 so Stripe retries.

| Event                                                                           | Effect                                                                                                                                        |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout.session.completed` (paid), `checkout.session.async_payment_succeeded` | Order paid, spot sold, role locked, materials available, F01 + C-E06 (sold). Fee and net filled in after commit from the balance transaction. |
| `checkout.session.completed` (unpaid)                                           | Delayed payment method: F02.                                                                                                                  |
| `checkout.session.expired`, `checkout.session.async_payment_failed`             | Pending order expired or failed, spot freed if this order still held it, F03.                                                                 |
| `charge.refunded`                                                               | `refunded_cents`; status `refunded` when fully refunded.                                                                                      |
| `charge.dispute.created`                                                        | Status `disputed`, ALERT log; also `dispute_after_payout` when the order is in a creator payout (GR-40).                                      |
| `transfer.reversed`                                                             | A creator payout transfer was reversed: `transfer_reversed` alert (GR-40, [payouts.md](payouts.md)).                                          |
| `account.updated`                                                               | Stripe Connect readiness (GR-8).                                                                                                              |

## Late payments

If a payment lands after the reservation was released, the order takes its old spot (or another free spot of the
role) while casting is still open. Otherwise it is marked paid with `needs_refund`, logged as an ALERT, refunded in
full on Stripe (idempotency key `order:{id}:refund`), and the fan gets X07. Such an order never holds a spot (the
one-live-order-per-spot index excludes `needs_refund`), so a role is never oversold. If the refund call fails, the
order keeps `needs_refund` for an admin.

## Refunds

`charge.refunded` records `refunded_cents`. A full refund sets the order to `refunded` and puts the spot it bought
back on sale (`available`); a partial refund keeps the spot sold. Late or duplicate payments never held a spot.

## One fan, two checkouts

A fan can pay in one tab and start a new checkout in another before the webhook lands. Each order stores the
`participant_id` it was started from, and fulfilment locks that participant before the order, so:

- A payment for an older order makes it the fan's order again (cast record, materials available to the creator). The
  newer pending order is released and its Stripe session expired after commit, so the fan is not charged twice.
- If the fan already has another paid order, the new payment is a duplicate: it never takes a spot, and is refunded
  like a late payment (`order.late_payment` with `reason: duplicate`).

## Emails

Order emails go through the domain event outbox (`order.paid`, `order.payment_processing`,
`order.payment_not_completed`, `order.refund_initiated`) with idempotency keys like `order:{id}:F01`, so a retried
event or outbox run never sends twice.

## F06

`GET /api/orders/:id/status` with the order view token (`?t=` from the success URL, or `X-Order-Token`). Wrong or
missing token: 404. States: pending, paid, failed, refunding, refunded, disputed. `useOrderStatus` polls every
2 seconds for up to 60 seconds.

## Casting pass (GR-37)

`GET /api/orders/:id/pass.png` with the same order view token (`?t=`, or `X-Order-Token`; `&download=1` saves it
instead of showing it). A 1080×1350 PNG with GuestRole branding, the project artwork (or a brand block), the role,
project, creator, spot number and order reference. Never the fan's photos, name or email.

- Only for a paid personal order. Wrong, missing, revoked or another order's token: 404, like the status page.
  Gift orders (the buyer is not in the cast, and the recipient must not learn the role from it), pending, failed,
  refunding, refunded and disputed orders: 409 `pass_not_available` with `reason`.
- F06 shows it from `pass` in the status response (`imagePath`, `spotNumber`; null when there is none);
  `castingPassUrl(pass, token, { download })` in `@guestrole/queries` builds the URL. The F01 email's "Download
  casting pass / receipt" button opens F06 with the token.
- Rendered on request with satori and resvg (about 150 ms), with Inter for Latin, Cyrillic, Greek and Vietnamese.
  Characters outside those (emoji, CJK, Arabic) are left out rather than drawn as boxes; an empty field falls back
  to a generic label. Broken or missing artwork falls back to the brand block. 20 renders a minute per IP;
  `Cache-Control: private` and `Referrer-Policy: no-referrer` because the URL carries the token.
- The design is a placeholder until the Figma pass screen is final: layout lives in `casting-pass.render.ts`.
