# Checkout (GR-14)

`POST /api/checkout` with the participant draft token. In one transaction it:

1. Locks the participant row (one checkout at a time per draft) and refuses if it already has a pending or paid order.
2. Checks the project is `casting_open` and before `closes_at`, and that the draft is complete (same check as F04).
3. Locks one available spot with `SELECT … FOR UPDATE SKIP LOCKED`. None left: 409 `sold_out`.
4. Creates the order: `pending`, role snapshot, gross from the role price, commission `round(gross * 1000 / 10000)`.
5. Marks the spot `reserved` until the reservation ends, links the participant, issues the F06 order link token.

Then it creates the Stripe Checkout Session (mode payment, server price, `client_reference_id` and metadata
`order_id`, `transfer_group` = order ID, idempotency key from the order ID). If Stripe fails, the order is marked
`failed` and the spot freed (502 `payment_provider_error`).

## Timing

|                             |                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------- |
| Stripe session `expires_at` | now + 30 min (`RESERVATION_TTL_MINUTES`) + 60 s, so it meets Stripe's 30 minute minimum            |
| Spot `reserved_until`       | session expiry + 5 min (`RESERVATION_WEBHOOK_GRACE_SECONDS`) for a payment made at the last second |
| Sweeper                     | every 5 minutes, releases pending orders past `reservation_expires_at`                             |

## Returning and cancelling

- Pay again with an open, unexpired session: the same session URL comes back (`reused: true`).
- Session already complete but no webhook yet: 409 `payment_processing`.
- Stripe cancel URL (never built without a creator slug; publishing requires one): `/{slug}/{projectShortId}/roles/{roleId}/checkout?cancelled=1`. F05 calls `POST /api/checkout/cancel`,
  which expires the Stripe session first, then expires the order and frees the spot. If Stripe says the session was
  already paid (the fan paid in another tab), nothing is released and the answer is
  `{ released: false, paymentProcessing: true, orderId }`; the paid webhook completes the order.
- Each order stores the `participant_id` it was started from, so the webhook links a payment to the right fan even
  after they moved on to a newer order (GR-15).
- Releasing only ever touches `pending` orders, so a paid order is never released.

Locking the role happens on payment (GR-15), not here.
