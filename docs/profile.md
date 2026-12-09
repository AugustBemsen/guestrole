# Creator profile and slug (GR-7)

The signed-in creator's own profile, for C06 (profile setup after sign-up) and C11 (settings). Signed in with a
verified email (403 `email_not_verified` before that), like the rest of the studio.

| Route                                     | What it does                                                                     |
| ----------------------------------------- | -------------------------------------------------------------------------------- |
| `GET /api/creators/me/profile`            | Slug, display name, bio, links, `avatarUrl`, `profileCompleted`.                 |
| `PUT /api/creators/me/profile`            | Save the profile. `slug` and `displayName` required; omitted `bio`/`links` stay. |
| `GET /api/slug-available?slug=`           | Live check: `{ slug, available }`, or `available: false` with a `reason`.        |
| `POST /api/creators/me/avatar/upload-url` | Signed upload into public assets (`pa/avatars/{creatorId}/...`), 10 minutes.     |
| `POST /api/creators/me/avatar`            | Confirm: sniffs the bytes, sets the avatar, deletes the previous one.            |
| `DELETE /api/creators/me/avatar`          | Remove the avatar.                                                               |

## Slug rules

- 3 to 30 characters of `a-z`, `0-9` and `-`, starting with a letter and not ending with `-`
  (`slugProblem` in `apps/api/src/modules/creators/slug.ts`). The DB check `CHK_creators_slug_format` enforces the
  same pattern.
- Reserved: the GR-7 list (admin, api, login, register, terms, privacy, refunds, guidelines, support, gift, claim, c,
  f, w, www, help) plus the web app's own first path segments (studio, cast, checkout, ...). 422 `slug_reserved`.
- Taken (409 `slug_taken`) when another creator has it now, deleted their account with it, or used it before.
- Every creator gets a slug at sign-up from their display name, so links never break. C06 lets them change it.

## Changing a slug

The old slug goes into `creator_slug_history` (one row per old slug, unique). It stays reserved for that creator
forever and the public casting page (GR-11) redirects it to the current one, so links in sent emails keep working.
The creator can take an old slug back, which removes it from history. Registration also skips old slugs.

Two creators saving the same slug at once: the save locks the creator row and re-checks, and the unique index on
`creators.slug` decides the last race; the loser gets 409 `slug_taken`. The e2e test runs this five times.

## First save

`profileCompleted` turns true on the first save (C06 done) and the welcome email (C-E04) goes out once, keyed
`creator:{id}:C-E04`. Later saves (C11) send nothing.

## Avatar

JPEG, PNG or WebP, 5 MB max, served from the public assets bucket. Confirm reads the first bytes: anything that is
not one of those images is deleted and answers 422 `file_type_mismatch`. A key outside your own folder answers 422
`not_your_upload`; nothing uploaded answers 422 `not_uploaded`.

## Web

Types in `@guestrole/types` (`CreatorProfile`, `SlugAvailability`, `UpdateProfileInput`, `ProfileErrorCode`). Hooks
in `@guestrole/queries`: `useMyProfile`, `useSlugAvailability` (pass the 300 ms debounced value), `useUpdateProfile`,
`useAvatarUpload`, `useRemoveAvatar`.
