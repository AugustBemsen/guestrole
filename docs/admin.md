# Admin tools (GR-32)

The API behind the support console. The console UI (ADMIN surface) is not built here; types are in
`packages/types/src/admin.ts`, hooks in `packages/queries/src/admin.ts`, requests in `bruno/admin`.

## Admin accounts

Admins are rows in `users` with `role = 'admin'` and no creator profile. They are separate accounts:

```sh
ADMIN_PASSWORD='at least 12 characters' pnpm admin:create --email support@example.com
pnpm admin:create --email support@example.com < password.txt
```

The password never goes on the command line. Running it again for an admin sets a new password and ends every
session. A creator's email is refused.

- Creators cannot sign in to the console and admins cannot sign in to the studio (same 401 either way).
- `POST /api/admin/session` signs in: a JWT with audience `guestrole-admin`, valid 12 hours
  (`ADMIN_SESSION_TTL_SECONDS`), no refresh. It is set as the httpOnly cookie `gr_admin`, Path `/api/admin`,
  SameSite Strict, Secure outside local dev. Sign-in is limited to 5 per 15 minutes per IP and is audited
  (`admin.sign_in`).
- **Every other `/api/admin` route answers 404** to anyone without a valid admin session, creators included, so
  the console does not admit it exists.

## Audit log

`admin_audit_log`: admin, action, target type and ID, reason, details, time.

- Every action requires a `reason` (5 to 1000 characters) and writes exactly one row. Order, link and restriction
  actions write it in the same transaction as the change. Cancel and payouts call services with their own
  transaction, so their row is written right after a successful change. A refused action writes nothing.
- Views of personal data are logged without a reason: `view.search` (a hash of the query, never the query, which
  may be an email), `view.creator`, `view.project`, `view.order`.
- `GET /api/admin/audit` lists it, newest first, 50 per page, filtered by admin, target or action; `before` pages back.

## Views

| Route                     | What it shows                                                                                                                                             |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/search?q=`    | Exact match only: creator slug or login email, project title or short ID, order ID, Stripe payment intent, or a fan's, buyer's or gift recipient's email. |
| `GET /admin/creators/:id` | Profile, login email, restriction, Stripe account with a dashboard link, projects, payouts.                                                               |
| `GET /admin/projects/:id` | Status and dates, roles with sold and reserved counts, every order.                                                                                       |
| `GET /admin/orders/:id`   | Payment with a Stripe link, refund, gift, cast member, material slots (no file links), spot, payout, the order's email history.                           |

## Actions

| Route                                               | Action                                            | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /admin/orders/:id/resend`                     | `email.resend.cast_link` / `.gift_links`          | F04 with a fresh cast link, or G01 again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `POST /admin/orders/:id/reissue-link`               | `link.reissue.cast` / `.gift`                     | Cast: every cast link dies, F04 brings a new one. Gift: `gifts.token_version` moves on, so the old claim and management links die (they are derived from the version, see `gifts.md`); the buyer gets **G10** with the new ones, the claim link only while the gift is unclaimed and not expired.                                                                                                                                                                                                                                                                        |
| `POST /admin/orders/:id/revoke-link`                | `link.revoke.cast` / `.gift_claim`                | No replacement. A revoked gift reads `revoked` on F08. 409 if the gift is not unclaimed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `POST /admin/orders/:id/refund`                     | `order.refund`                                    | Full (no `amountCents`) or partial. One refund per order (409 `refund_exists`; anything more goes through the Stripe dashboard). Uses the GR-24 refund job: Stripe key `refund:{orderId}`, X07 then X08.                                                                                                                                                                                                                                                                                                                                                                 |
| `POST /admin/projects/:id/cancel`                   | `project.cancel`                                  | The GR-24 cancel with trigger `admin`. 409 if already cancelled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `POST /admin/creators/:id/restrict` / `unrestrict`  | `creator.restrict` / `.unrestrict`                | Restricting ends every session (refresh tokens revoked, session version bumped), blocks sign-in and refresh (403 `account_restricted`) and publishing (blocker `creator_restricted`). It also hides the public profile and casting pages (404, old slugs too) and stops new purchases: drafts, checkouts and gift checkouts answer 409 `creator_unavailable`, and open checkouts are released (`releasedCheckouts`). Existing fans keep their casting links, materials, updates and support (Nai, 11 Dec). Live projects keep running: cancel them separately if needed. |
| `POST /admin/creators/:id/payouts`                  | `payout.record`                                   | Manual payout of eligible orders at their ledger net (GR-26).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST /admin/payouts/:id/paid`                      | `payout.mark_paid`                                | With the Stripe transfer ID (`tr_…`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `POST /admin/creators/:id/payouts/pause`, `/resume` | `creator.payouts_pause`, `creator.payouts_resume` | Stops or restarts automatic payouts for the creator (GR-40). Earnings keep becoming eligible.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST /admin/orders/:id/payout-hold` `{ held }`     | `order.payout_hold`, `order.payout_release`       | Keeps one order out of payouts (a complaint); release puts it back to eligible, or pending before its review ends. 409 once paid or while its transfer is unsettled.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `POST /admin/payouts/:id/retry`                     | `payout.retry`                                    | A failed automatic payout: its held orders become eligible and the job pays the creator now.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `POST /admin/participants/:id/materials/view`       | `materials.view`                                  | The only way an admin opens a fan's files: 5-minute links to the current version of each slot.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## Partial refunds

An admin refund of part of an order is goodwill: the order stays `paid`, the spot stays sold and the fan stays
in the cast. In the creator's ledger the order keeps earning, less the refunded part (commission and fee
unchanged), counted from the moment the refund is requested so a payout never includes money on its way back.
A full refund follows the usual rules (refunded, net 0, platform absorbs the fee).

**Open product question:** whether a partial goodwill refund should come out of the creator's net (the default
here) or the platform's commission.
