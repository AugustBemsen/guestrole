# Cast updates (GR-22)

C12 in Studio. A creator sends a private message, with an optional image or clip, to the whole cast or to chosen
roles and spot numbers. Never public, never shows fan names or emails, no replies.

| Route                                                    | Who     | What                                               |
| -------------------------------------------------------- | ------- | -------------------------------------------------- |
| `GET /api/projects/:id/updates/audience`                 | Creator | Roles and spot numbers of the paid cast            |
| `POST /api/projects/:id/updates`                         | Creator | Create; text sends now, media answers a signed PUT |
| `POST /api/projects/:id/updates/:updateId/media/confirm` | Creator | Check the uploaded file, start sending             |
| `GET /api/projects/:id/updates`                          | Creator | History: recipients and delivery summary           |
| `GET /api/projects/:id/updates/:updateId`                | Creator | One update                                         |
| `GET /api/projects/:id/updates/:updateId/media`          | Creator | 5-minute preview link                              |
| `GET /api/u/:token`                                      | Fan     | P05/P06 media viewer (30-day link, one recipient)  |
| `GET /api/cast/:token/updates/:updateId/media`           | Fan     | Media from the casting page (GR-53)                |

## Rules

- Recipients come from `castMembers` (`materials/cast-materials.ts`): paid, not being refunded, consented, gift
  only once claimed, project not cancelled. Unpaid fans and unclaimed gifts never receive updates.
- Audience: `{ type: 'all' }`, or `{ type: 'selected', roles: [{ roleId, spots? }] }`. A role or spot without paid
  cast is 422 `unknown_role` / `unknown_spot`. Nobody to send to is 422 `no_recipients`.
- Mystery check (Q5 default, manual): if any recipient is a gift recipient, `mysteryConfirmed: true` is required
  (422 `mystery_confirmation_required`). P05 and P06 never include the role name or role artwork, for anyone.
- Message 1 to 2000 characters. Media: jpeg, png or webp up to 10 MB; mp4 up to 100 MB. Stored in private media,
  type sniffed on confirm; a mismatch deletes the file and the update (422 `file_type_mismatch`). Never attached
  to emails.
- Only while casting is open or in production (409 `updates_locked`).
- `idempotencyKey` (a UUID per Send click) is unique per project: a double click creates one update. Replaying a
  key while media is awaited returns a fresh upload URL.
- Recipients are fixed when sending starts (create for text, confirm for media), one `update_deliveries` row
  each. Updates whose media never arrived are deleted after a day.

## Delivery (job `update-deliveries`, every 30 seconds, heartbeat-monitored)

- Claims up to 50 due deliveries per batch (`FOR UPDATE SKIP LOCKED`, 5-minute lease), so instances share work.
- Re-checks each recipient: a refund or cancellation since sending marks the delivery `skipped`.
- Sends P05 (all cast) or P06 (selected), key `update:{updateId}:{participantId}`, with the fan's casting link
  and, for media, a per-recipient `/u/{token}` link (30 days).
- A failed email is retried with backoff (1, 2, 4, 8 minutes) under the same key, up to 5 attempts; then the
  delivery is `failed` and an `ALERT` is logged. The provider never sends the same key twice in 24 hours, so a
  retry can't duplicate an email that actually went out.
- The update becomes `sent` when no delivery is pending. History shows `{ pending, sent, failed, skipped }`.

## Fan side

- The casting page (`GET /api/cast/:token`) lists the updates the fan received, with `mediaKind`.
- `/u/{token}` shows the creator, project, message and a 5-minute media link, plus the support email. 401
  `link_invalid`, 410 `link_expired`, 403 `not_cast` after a refund or cancelled project.
