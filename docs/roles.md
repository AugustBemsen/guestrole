# Roles (GR-19)

Studio role management for the project's creator. Another creator's project or role answers 404.

| Route                                 | What it does                                                                     |
| ------------------------------------- | -------------------------------------------------------------------------------- |
| `GET /api/projects/:projectId/roles`  | C13 list: sold, reserved and available counts, `locked` and `editable` per role. |
| `POST /api/projects/:projectId/roles` | Add a role and its spots (draft or casting open). Reopens a sold-out project.    |
| `PATCH /api/roles/:roleId`            | Edit an unsold, unreserved role, including `totalSpots`.                         |
| `POST /api/roles/:roleId/spots`       | Add 1 to 100 spots to any role while casting is open, locked or sold out too.    |
| `DELETE /api/roles/:roleId`           | CM08: soft delete an unsold role; its unused spots are removed.                  |

Rules:

- A role locks on its first paid order (GR-15). A locked role is read only (409 `role_locked`), except Add spots.
  Spots never go down on a locked role.
- While a checkout holds a reservation, edit and delete answer 409 `role_reserved` (try again in a few minutes).
- Add spots: casting open only (409 `project_not_live` in draft, where you edit `totalSpots` directly;
  `casting_closed` after Finish casting).
- A live project keeps at least one role (409 `last_role`).
- Every write takes the role row `FOR UPDATE`; checkout holds it `FOR SHARE` while it reserves, so an edit and a
  reservation never interleave and new spot numbers never collide (GR-17 harness covers both).
- A fan whose draft is on a deleted role gets 409 `role_unavailable` at Pay.

## Role fields (GR-9)

- Price 500 to 1,000,000 cents (USD 5 to 10,000), 1 to 500 spots; DB checks `CHK_roles_price_max` and
  `CHK_roles_total_spots_max` back the validation. Add spots stops at 500 (409 `spots_limit`).
- `extras`: creator-defined material slots (label, photo, required or optional), up to 10, stored in `roles.extras`
  and read by `slotsForRole`. The selfie and the optional standard angles always come first. Send existing `slot`
  keys back so uploads stay attached; new ones get `extra_xxxxxxxx`. Voice slots answer 400 `feature_disabled` while
  voice requirements are a beta feature.
- Artwork: `POST /api/roles/:roleId/artwork/upload-url`, then `POST /api/roles/:roleId/artwork` with the key. Same
  lock rules as any edit.
- `consentVersion` is set on create and stamped again at publish.
