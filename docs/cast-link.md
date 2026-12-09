# Fan casting page link (GR-53)

Fans never have accounts. Every order email carries a private link to `/cast/{token}`, where the fan sees their
casting details and adds or replaces photos.

## Token

- 32 random bytes (base64url), stored as a SHA-256 hash in `action_tokens` with purpose `participant_access`,
  scoped to one participant. Each email gets a fresh token; older ones keep working.
- A link stops working `CAST_LINK_GRACE_DAYS` (30) after the project is released or cancelled (410 `link_expired`),
  or when revoked (`CastLinkService.revokeAll`, for admin in GR-32). Unknown, expired or revoked tokens answer 401
  `link_invalid`. Both states offer "Send me a new link".
- `CastLinkGuard` resolves the participant from the path on every request; no ID from the client is trusted and
  no session or cookie is set. Lookups are rate limited per IP.

## Routes

| Route                                        | What it does                                                          |
| -------------------------------------------- | --------------------------------------------------------------------- |
| `GET /api/cast/:token`                       | Casting details: project, creator, role, spot number, status, updates |
| `GET /api/cast/:token/materials`             | Slots with 5-minute signed thumbnails and `canChange`                 |
| `POST /api/cast/:token/materials/upload-url` | Signed upload for one of the role's slots                             |
| `POST /api/cast/:token/materials/confirm`    | Checks the file; it becomes the slot's new version                    |
| `POST /api/cast/resend-link`                 | Emails a fresh link (F04); same answer for unknown emails             |

## Rules

- Only a cast member (paid, refunded or disputed order) sees the page; anyone else gets 403 `not_cast`.
- Photos can be added or replaced while the project is casting open or in production, on a paid order. Otherwise
  409 `materials_locked`. A replacement is a new version; the old one becomes `superseded` and the creator sees only
  the latest.
- The creator gets C-E07 when a cast member changes materials, at most once per cast member per hour
  (`MATERIALS_NOTICE_WINDOW_SECONDS`); later changes in that hour show as new in Studio.
- Resend: 5 requests per hour per IP, and at most 3 link emails per cast member per hour.
- Gift recipients (GR-30) reach this page after claiming. Until the project is released the role's ID, name and type
  are null and the promised appearance is never shown; `gift.disclosure` carries the creator's consent-safe summary.
  They consent with `POST /api/cast/:token/consent` (no refund policy) and finish with `POST /api/cast/:token/submit`.
  Uploads before submit don't send C-E07; submit sends it once.
- Consent is shown read only; withdrawing it goes through support.
