# Creator Home (GR-10)

`GET /api/creators/me/home` feeds C07 and the CM01 share modal. Signed-in creator with a verified email.

## Variants

Home shows the creator's active project (draft, casting open or in production). Released and cancelled projects live
in C09, so a creator with only those sees `empty`.

| Variant         | When                                              | Actions                                                            |
| --------------- | ------------------------------------------------- | ------------------------------------------------------------------ |
| `empty`         | No active project                                 | create_project                                                     |
| `draft`         | Draft                                             | continue_editing, publish, delete_draft                            |
| `casting_open`  | Casting open and a spot is available or reserved  | share, edit, roles, materials, cast_update, finish_casting, cancel |
| `sold_out`      | Casting open and no spot is available or reserved | same as casting_open                                               |
| `in_production` | In production                                     | materials, cast_update, release, cancel                            |

Actions whose screens belong to later tickets are listed anyway; the screen shows them disabled until they land.

## Stats

One SQL query (`CreatorHomeService.stats`). "Paid" means `payment_status = 'paid'` and `needs_refund = false`, so a
duplicate or late payment waiting for its refund is not income; pending, failed, expired and refunded orders never
count. Orders on deleted roles still count, so `paidOrders` and `grossCents` match the orders table exactly (the e2e
test checks this against a direct query).

- `roles`: per live role, paid orders over total spots.
- `paidOrders`, `grossCents` (+ `currency`).
- `outstandingMaterials`: paid cast members whose materials are incomplete or need a replacement.
- `project.closesAt` with `serverTime` for the countdown, `project.releaseEstimate` (`YYYY-MM`), `stripeReady`.

## Share (CM01)

Once the project is public: `share.path` is `/{slug}/{shortId}` (GR-11), `share.url` the full web URL, plus title
and artwork for the modal. Copy `url`; use `navigator.share` when the browser has it.

## Web

Type `CreatorHome`; hook `useCreatorHome` (refetches every 30 seconds). Project and role mutations invalidate it.
