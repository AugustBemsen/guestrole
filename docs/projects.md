# Project editor and publish gate (GR-9)

The creator builds a casting call on one page (C08): project section, roles section, review section. The draft is
private and autosaves; Publish opens casting. C15 edits a live project. Signed-in creator with a verified email;
another creator's project answers 404. Status changes go through the lifecycle service (GR-5, `docs/schema.md`).

| Route                                       | What it does                                                          |
| ------------------------------------------- | --------------------------------------------------------------------- |
| `POST /api/projects`                        | Start a draft (any fields). 409 `other_active_project` if one exists. |
| `GET /api/projects/:id`                     | The project, its roles (as in C13) and `editableFields`.              |
| `PATCH /api/projects/:id`                   | Autosave and C15 edits.                                               |
| `GET /api/projects/:id/publish-check`       | Every reason publish would fail, for the review section.              |
| `POST /api/projects/:id/publish`            | Publish; 422 `PublishBlocked` with `reasons`.                         |
| `DELETE /api/projects/:id`                  | Delete a draft (409 once published).                                  |
| `POST /api/projects/:id/artwork/upload-url` | Signed upload into public assets (`pa/projects/{id}/...`).            |
| `POST /api/projects/:id/artwork`            | Confirm: sniffs the bytes, sets the artwork, deletes the old one.     |

Roles: `POST /api/projects/:id/roles`, `PATCH /api/roles/:roleId` and the rest in `docs/roles.md`.

## Fields

| Field             | Rules                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| `type`            | film, series_episode, music_video, sketch, other (`PROJECT_TYPES`).                            |
| `title`           | 1 to 80 characters.                                                                            |
| `description`     | Up to 2000 characters.                                                                         |
| artwork           | Required to publish. JPEG, PNG or WebP, 10 MB max, public bucket.                              |
| `previewUrl`      | Beta: 400 `feature_disabled` while `FEATURES.previewVideo` is off.                             |
| `closesAt`        | ISO 8601 with an offset or `Z`; stored in UTC. The client shows it in the creator's time zone. |
| `releaseEstimate` | `YYYY-MM`, stored as the first of the month.                                                   |
| `disclosures`     | `{ modelTraining: boolean }`. AI generation is always disclosed (`aiGeneration: true`).        |

A draft accepts any of these at any time, `null` clears one, and unknown fields (`status`) answer 400. Dates on a
draft are only checked at publish, so autosave never fails halfway through a form.

## Publish

`lifecycle.publish` checks, and `publish-check` lists, every one of:

- `missing_field`: type, title, description, artwork, closesAt, releaseEstimate, modelTraining.
- `closes_at_in_past`, `release_estimate_in_past`, `release_before_close` (release month before the closing month).
- `no_roles`; `role_incomplete` with `roleId` and `fields` (a role needs its promised appearance: it is what the fan
  pays for).
- `stripe_not_ready` (link to the Stripe Connect flow, GR-8), `creator_slug_missing`, `other_active_project`.

On success, in the same transaction: status `casting_open`, `publishedAt`, `releaseEstimateOriginal` kept,
`aiGeneration` on, every role stamped with the current fan consent version, and one `spots` row per seat (roles from
the API already have them; any gap is filled). Then the CM01 share modal (GR-10).

## After publish (C15)

Only description, artwork and release estimate change, and `closesAt` can move later (default for Q4). Type, title,
disclosures and preview are locked: a changed value answers 409 `field_locked` with `fields`, an unchanged one is
accepted so the editor can resend the whole form. A shorter or cleared closing time answers 409
`closes_at_shortened`. Changed dates are checked right away (422 `invalid_field`). In production only the release
estimate can move (409 `field_locked` otherwise); moving it on a live project emails the cast (P07, GR-27, see
`docs/emails.md`). Released and cancelled projects are read only (409 `project_not_editable`). Roles keep their own rules (GR-19).

## Changing the release estimate (CM06, GR-36)

`POST /api/projects/:id/release-estimate` with `{ releaseEstimate: 'YYYY-MM', note }`, while casting is open or in
production (409 `project_not_editable` otherwise). The month must differ from the current one (422
`estimate_unchanged`) and is checked like any live date (422 `invalid_field`: past, or before casting closes). The
note is required, 1 to 500 characters after trimming, and must not name a claimed mystery gift's role (422
`names_mystery_role`).

- Only `release_estimate_current` moves. `release_estimate_original` (what fans bought into, for refund
  eligibility) is set once at publish and never changes.
- Every move is a row in `release_estimate_changes` (from, to, note; append only). `GET
/api/projects/:id/release-estimate/changes` lists them, newest first. A `PATCH` that moves a live estimate needs
  `estimateChangeReason` (same rules) and lands in the same history.
- Changes lock the project row, and the history is ordered by insert time, so racing requests leave one unbroken
  chain (e2e test with six at once).
- P07 goes to the cast once per change (key `estimate:{changeId}:P07:{participantId}`), so moving back to an
  earlier month tells them again. A change superseded before the outbox runs is skipped: only the latest is sent.
- No email to the creator: they made the change (`docs/emails.md`).

## One active project

A creator has at most one draft, casting_open or in_production project: a partial unique index
(`UQ_projects_one_active_per_creator`) is the final guard, and Create answers 409 `other_active_project` with the
active project's id and status. Two tabs creating at once get one draft and one 409 (e2e test, five rounds).

## Web

Types in `@guestrole/types` (`ProjectDetail`, `ProjectFieldsInput`, `PublishCheck`, `PublishBlocker`). Hooks in
`@guestrole/queries`: `useProject`, `usePublishCheck`, `useCreateProject`, `useUpdateProject` (autosave on blur and
every 10 seconds of change), `usePublishProject`, `useChangeReleaseEstimate`, `useReleaseEstimateChanges` (CM06), `useDeleteDraft`, `useProjectArtworkUpload`,
`useRoleArtworkUpload`.

## Strict booleans

The global ValidationPipe converts types implicitly, which turns any string into `true` for a boolean field. Every
boolean DTO field carries `@StrictBoolean()` (`src/common/strict-boolean.ts`) so `"false"` is a 400, not consent.
