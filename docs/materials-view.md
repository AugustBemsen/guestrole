# Cast materials for the creator (GR-20)

C14 in Studio. All routes need a signed-in creator and the creator's own project (another creator's answers 404).
A cancelled project answers 409 `project_cancelled` (GR-24).

| Route                                                       | What                                             |
| ----------------------------------------------------------- | ------------------------------------------------ |
| `GET /api/projects/:id/materials`                           | The cast by role and spot, with current files    |
| `GET /api/projects/:id/materials/:materialId/download`      | One file, 5-minute attachment link               |
| `POST /api/projects/:id/materials/cast/:participantId/seen` | Card opened: clears the member's New badges      |
| `POST /api/projects/:id/materials/exports` `{ roleId? }`    | Start a ZIP of the project or one role (202)     |
| `GET /api/projects/:id/materials/exports/:exportId`         | Export status; a fresh 15-minute link when ready |

## Who and what is visible

Enforced in the SQL of `materials/cast-materials.ts`, the only source for the screen, downloads and ZIPs:

- the creator's own, not cancelled project;
- a paid order that is not being refunded (late or duplicate payments never);
- recorded consent;
- a gift only once claimed;
- files verified, not deleted, `access_state = available` (superseded, pending payment and revoked never).

Cast members show their first name only. No email or full name leaves the API.

## Screen data

- Grouped by role (creation order), then spot number; `label` is `Villain #2`.
- Slots in the role's order, selfie first. Only the selfie is required: an empty optional slot is `file: null`,
  shown as Not provided.
- `outstanding` per member: materials incomplete or an open replacement request. `variant` is `empty` (no paid
  cast), `outstanding` (any member outstanding) or `available`.
- Each file: 5-minute thumbnail link (photos), version, replacement state, `isNew`, `fileName`.

## New badge

`materials.new_for_creator` is set when a cast member who has paid uploads or replaces a file (cast link, GR-53).
Uploads made before payment are not new. It clears when the creator opens the member's card (`…/seen`) or downloads
that file.

## ZIP exports

Table `exports` (`project_id`, `role_id` or null, `requested_by`, `status`, `object_key`, `file_count`,
`size_bytes`, `expires_at`). The export job (every 10 seconds, heartbeat `material-exports`; a request also starts
it at once on instances running jobs):

1. claims one export with `FOR UPDATE SKIP LOCKED` (a build stuck for 15 minutes is taken again; 3 attempts);
2. checks the visibility rules again, then streams each current file from the private bucket into a ZIP (yazl,
   files stored without recompression) and uploads it in parts to `exports/{uuid}/{uuid}.zip`;
3. marks it `ready` with `expires_at` 24 hours later.

Project ZIPs have a folder per role (`villain/villain-2-photo_selfie-v3.jpg`); role ZIPs are flat. Memory stays
flat whatever the size. Once an export is 24 hours old the job deletes the file and marks the export `expired`.

## Web

`useProjectMaterials`, `useDownloadMaterial`, `useMarkCastMemberSeen`, `useStartMaterialsExport` and
`useMaterialsExport` (polls until done) in `@guestrole/queries`.
