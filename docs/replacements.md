# Replacement requests (GR-21)

The creator asks a cast member to replace or add specific files (CM02 in Studio). The fan answers on their secure
casting page (`/cast/{token}?request={id}`, GR-53), uploads only the requested slots, then submits.

| Route                                                               | Who     | What                                           |
| ------------------------------------------------------------------- | ------- | ---------------------------------------------- |
| `POST /api/projects/:id/materials/cast/:participantId/replacements` | Creator | `{ slots, reason }`: open a request (201)      |
| `GET /api/cast/:token/materials`                                    | Fan     | `replacement`: the open request, or null       |
| `GET /api/cast/:token/replacements/:requestId`                      | Fan     | The request, whatever its status               |
| `POST /api/cast/:token/materials/upload-url` `{ …, requestId }`     | Fan     | Upload under the request: requested slots only |
| `POST /api/cast/:token/replacements/:requestId/submit`              | Fan     | Close the request once every slot has a file   |

## Rules

- Only a cast member the creator can see (the visibility rules of `materials/cast-materials.ts`): own project, paid,
  consented, gift claimed. Anyone else is a 404.
- Materials must still be changeable: casting open or in production, else 409 `materials_locked`.
- `slots` are the role's slot keys; an empty optional slot can be asked for too. Unknown keys: 422 `unknown_slot`.
  `reason` is 1 to 500 characters, trimmed, and quoted in the fan's emails.
- One open request per cast member (partial unique index `UQ_replacement_requests_one_open`): 409
  `replacement_already_open`. A request past its time that the job has not swept yet is expired on the spot, so it
  never blocks a new one.
- While open: the member's `materialsStatus` is `replacement_requested` (the Studio card shows Outstanding and the
  request) and the current files of those slots have `replacementState: requested`.
- Uploads with `requestId` outside the requested slots: 422 `slot_not_requested`. Uploads under an open request
  don't send the usual materials update to the creator; submitting does.
- Submit needs a file uploaded since the request for every slot (422 `replacement_incomplete` with `missing`).
  A request that is no longer open answers 409 `replacement_closed` with its `status`.
- On submit: request `fulfilled`, new files `replacementState: replaced` and New for the creator, older versions
  superseded (never downloadable), member back to `submitted`.

## Timing (job `replacements`, every 10 minutes, heartbeat-monitored)

- P02 reminder once, 3 days after the request if still open.
- Expiry after 7 days: status `expired`, the original files stay, the member is no longer flagged. The fan's link
  then shows the expired request with the support address.
- Cancelling the project (GR-24) cancels its open requests.

## Emails

| Code  | To      | When                     | Key                      |
| ----- | ------- | ------------------------ | ------------------------ |
| P01   | Fan     | Request opened           | `replacement:{id}:P01`   |
| P02   | Fan     | 3 days, still open       | `replacement:{id}:P02`   |
| P03   | Fan     | Submitted                | `replacement:{id}:P03`   |
| C-E07 | Creator | Submitted (new material) | `replacement:{id}:C-E07` |

Fan emails link to `/cast/{token}?request={id}` and never name a gift's role.
