# Mystery gifts: purchase (GR-29) and claim (GR-30)

A buyer pays for a spot on behalf of someone else. The buyer never uploads materials. The recipient claims the
gift through a private link, verifies their own email, consents and uploads their own photos (GR-30). Gifting is
off until `GIFTS_ENABLED=true`.

## Flow

1. F03 shows "Gift this role" when `giftable` is true (GIFTS_ENABLED and the role can be bought).
2. F05 gift form: buyer name and email, recipient name, optional recipient email, optional message (300
   characters), and the acknowledgment checkbox. The form generates `checkoutKey` (a UUID) once.
3. `POST /api/gifts/checkout` reserves a spot exactly like the fan checkout (same lock order, same 30-minute
   hold) and returns the Stripe Checkout URL. The same key again returns the open session (double submit, back
   button). A key whose session ended releases that spot and starts again.
4. Cancel on Stripe returns to `…/roles/{roleId}/gift?cancelled=1&k={checkoutKey}`; the page calls
   `POST /api/gifts/checkout/cancel` to release the spot.
5. The webhook (`checkout.session.completed`) sells the spot, starts the 30-day claim window
   (`GIFT_CLAIM_TTL_DAYS`) and creates the recipient's participant with no email and no materials. The buyer
   gets G01, not F01.
6. Success page (F06) `GET /api/orders/:id/status?t=…` returns `gift.claimUrl` to copy and share. The management
   link only goes out by email (G01).
7. F07 `GET /api/gifts/manage/:token` shows the buyer what they bought: role, project, creator, recipient name,
   message, claim state and deadline, whether materials are complete, payment state. It never shows the
   recipient's email, photos or cast page. "Resend email" (`POST …/resend`) sends G01 again at most once an hour.

A late payment whose spot was gone, and a cancelled project, refund the buyer the same way as a fan order
(`refunds` table, X05/X07/X09 go to the buyer's email).

## Links

`/claim/{token}` (recipient) and `/gift/manage/{token}` (buyer) are HMAC-SHA256 tokens over the purpose, gift ID
and `gifts.token_version`, keyed by `GIFT_TOKEN_SECRET` (`gifts/gift-tokens.ts`). The database stores only SHA-256
hashes, yet the server can show the links again (F06, F07, G01 resend). The two purposes give unrelated tokens, so a
claim link never opens F07. Bumping `token_version` (admin reissue, GR-32) kills both links. Rotating
`GIFT_TOKEN_SECRET` kills every gift link.

Neither link works before the payment is confirmed; F07 answers 404 `link_invalid` for an unpaid, expired or
failed order.

## Claim status

`unclaimed` → `claimed` (GR-30) or `declined` (GR-30) or `revoked` (admin, GR-32). The API reports `expired` once
an unclaimed gift is past `claim_expires_at`; the expiry job (GR-31) writes it.

## Errors

| Code                     | Status | When                                                    |
| ------------------------ | ------ | ------------------------------------------------------- |
| `gifts_disabled`         | 404    | `GIFTS_ENABLED` is off                                  |
| `role_unavailable`       | 404    | Unknown role                                            |
| `sold_out`               | 409    | No free spot                                            |
| `project_closed`         | 409    | Casting is not open                                     |
| `already_paid`           | 409    | The same checkout key was already paid (with `orderId`) |
| `payment_processing`     | 409    | Stripe completed the session; the webhook is on its way |
| `payment_provider_error` | 502    | Stripe failed; the spot is released, retry              |
| `link_invalid`           | 404    | Unknown or not yet live management token                |
| `gift_not_active`        | 409    | Resend on a refunded or disputed gift                   |

## Claim (GR-30)

1. F08 `GET /api/claim/:token` answers `state` and, while `valid`, the mystery card (`gifts/secrecy.ts`): project
   title, artwork, release estimate, AI disclosures, creator, the role's `recipientDisclosure` and the slots to fill.
   Never the role's name, type, artwork, description, promised appearance, price or ID.
2. `POST …/start` with name and email sends G06: a 6-digit code and a button carrying a one-time link token, both
   valid 15 minutes and stored as keyed hashes (`gift_claim_verifications`). A new code consumes the previous one.
   At most 5 codes per gift per hour.
3. `POST …/verify` with `code` or `linkToken` locks the gift row and claims it: `claim_status = claimed`,
   `claimed_at`, the participant gets the verified name and email. Of two devices verifying at once, one wins and the
   other gets 409 `already_claimed`. Five wrong codes lock that code (410 `code_locked`). G02 goes to the buyer.
4. The answer is the recipient's private cast link token (GR-53). The claim link itself never opens their page,
   because the buyer holds it too.
5. On the cast link (F04 gift variant): `POST /api/cast/:token/consent` (no refund policy), photo uploads, then
   `POST /api/cast/:token/submit`. Submit needs consent and every required slot, sets `materials_status = submitted`,
   and sends G07 to the recipient and C-E07 to the creator. The creator's materials view lists a gift recipient only
   after submit.

States: `valid`, `claimed`, `expired` (past `claim_expires_at`, or the project was released first), `declined`,
`revoked`, `cancelled` (project cancelled or the payment refunded). An unknown or reissued link is 404
`link_invalid`.

Slot labels are creator text and reach the recipient: Studio should ask creators to keep extra slot labels neutral on
giftable roles.

## Secrecy (GR-31)

Nothing a recipient receives before the video may name their role.

- **Pages.** F08 returns the mystery card built by `recipientSafeRole` (`gifts/secrecy.ts`). `RecipientSafeRole` is a
  branded type, so a full role can't be passed where a safe one is expected. The cast page nulls the role's ID, name
  and type for a gift recipient until release, and lists only cast updates that were actually sent.
- **Templates.** `RECIPIENT_TEMPLATE_IDS` in `packages/emails` lists every template a recipient can get. A
  compile-time check fails the build if one of them takes a `role: string`.
- **Creator text.** Creator-written text is the only remaining way to leak the role. It is checked twice:
  - When it is written: a replacement reason or a release estimate reason that names a claimed gift's role (whole
    word, any case, current name or the name it sold under) gets 422 `names_mystery_role`. Cast updates already
    need the creator's mystery confirmation (GR-22).
  - When it is sent: `EmailService.send({ mysteryCheck })` checks P01, P05/P06 and P07 again. A match is not sent
    (status `suppressed`, `last_error = mystery_leak`), the admin gets A-ALERT `mystery_leak`, and an update
    delivery is marked skipped, so it never shows on the cast page either.
- **Stripe.** Checkout sessions carry only the buyer's email, so Stripe receipts go to the buyer.
- **Files.** Download names are `{slot}.{ext}`, and update media has no file name. Slot keys and labels come from
  creator text: keep them neutral on giftable roles.
- **Test.** `test/mystery-secrecy.e2e-spec.ts` runs the whole journey with a role named `SECRET_ROLE_SENTINEL` and
  searches every recipient response and email (subject, text and HTML, attributes and URLs included).
- **After release.** The video is out, so the cast page shows the role. P09 still doesn't name it.

## Rate limits

Checkout and cancel: 20 per hour per IP. F07: 60 per minute. Resend: 5 per hour per IP, plus once an hour per gift.
Claim page: 60 per minute. Send code: 10 per hour per IP. Verify: 20 per hour per IP.
