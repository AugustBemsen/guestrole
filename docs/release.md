# Release (GR-25)

CM04 in Studio: the creator adds the finished video's link and releases. The project leaves Home (C07) for
history (C09), and the creator can start a new project.

| Route                            | What                                                   |
| -------------------------------- | ------------------------------------------------------ |
| `GET /api/projects/:id/release`  | Preview: cast emailed, gifts, open replacements, hosts |
| `POST /api/projects/:id/release` | `{ releaseUrl, message?, confirmAppearances: true }`   |

## Rules

- Signed-in creator, own project (404 otherwise). Only from `in_production` (409 `InvalidTransition`).
- `releaseUrl`: an https link with a real host and no credentials, up to 2048 characters (422
  `invalid_release_url`). Any host is accepted; `hostKnown` is false outside `RELEASE_URL_HOSTS` (YouTube,
  youtu.be, Vimeo, TikTok, Instagram, X, and their subdomains), so Studio warns before submitting.
- `message`: optional, trimmed, up to 1000 characters. Shown in P09 and on the fan's casting page.
- `confirmAppearances: true` is required (Q7 default: every paid cast member appears as promised).
- Releasing again is a no-op (`changed: false`): nothing is saved or sent twice.

## In the release transaction

- Status `released`, `release_url`, `release_message`, `released_at`.
- Every paid order not owed a refund gets `eligible_at = released_at + REVIEW_WINDOW_DAYS` (7, pending P0).
- Open replacement requests are cancelled and their cast members unflagged; materials are final.
- Event `project.released`.

## Emails (outbox, after commit, one per key)

| Code  | To                                                                       | Key                                       |
| ----- | ------------------------------------------------------------------------ | ----------------------------------------- |
| P09   | Each cast member: paid, not refunding, consented, gift only once claimed | `release:{projectId}:P09:{participantId}` |
| P10   | The buyer of each claimed gift (Q8 default)                              | `release:{projectId}:P10:{orderId}`       |
| C-E10 | The creator, with the number of cast emailed                             | `release:{projectId}:C-E10`               |

P09 links the video and the fan's casting page, with no role name or artwork (gift recipients get the same
email). P10 says nothing about the recipient and links the public project page. Unclaimed gifts get no release
email (the gift flows handle them).

## Payout eligibility (job `payout-eligibility`, hourly, heartbeat-monitored)

Flips `payout_status` from `pending` to `eligible` once `eligible_at` has passed, for orders still paid and not
owed a refund. A refund before then keeps the order pending. No money moves: payouts are manual until the P0
decision. A refund or dispute after an order became eligible is for the earnings screens (GR-26) to hold.

## Fan side

The casting page (`GET /api/cast/:token`) shows `status: released`, `releaseUrl` and `releaseMessage`. Materials
and cast updates are locked once released.
