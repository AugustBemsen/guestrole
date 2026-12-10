# Media storage

S3-compatible object storage (Cloudflare R2 in production, MinIO locally, `pnpm db:up` starts both
Postgres and MinIO). CI uses moto's S3 server instead, because the MinIO image can no longer be pulled from Docker Hub. Code: `apps/api/src/modules/storage` (S3 client) and
`apps/api/src/modules/materials` (personal media rules).

## Buckets

| Bucket          | Holds                                              | Access                                            |
| --------------- | -------------------------------------------------- | ------------------------------------------------- |
| `public-assets` | Avatars, project and role artwork                  | Public read through the CDN (`PUBLIC_ASSETS_URL`) |
| `private-media` | Fan photos and voice, update media, image previews | No public access, no listing. Only presigned URLs |

Production setup (R2 or S3), done once in the provider console:

- `private-media`: public access off, no public bucket URL or custom domain, no listing.
- `public-assets`: public bucket URL or custom domain on (the CDN).
- CORS on both: allow `PUT` from the web app origin only, with headers `Content-Type` and `Content-Length`.
- An API token scoped to these two buckets, in `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`.

## Personal media flow

1. `POST /api/materials/uploads` (participant token) with `{ slot, mime, sizeBytes }`. Allowed: photos jpg, png,
   webp, heic up to 15 MB; voice mp3, m4a, wav and browser recordings (webm, ogg, mp4 audio) up to 25 MB, with a length check (GR-38) (`MEDIA_RULES` in `packages/shared`). Returns a
   presigned `PUT` valid 10 minutes with content type and exact length signed in. Keys are `pm/{uuid}/{uuid}`.
2. The browser `PUT`s the file straight to storage with the returned headers.
3. `POST /api/materials/:id/confirm` sniffs the magic bytes (`file-type`). A mismatch deletes the object and
   the row (422). A valid photo gets a private 800 px WebP preview (`sharp`; HEIC has no preview). The new
   file supersedes the previous one in its slot.
4. `GET /api/materials/:id/download[?variant=preview]` checks access and returns a `GET` URL valid 5 minutes
   with `Content-Disposition: attachment`.

Who can download (`canDownload` in `media-access.ts`):

- the participant, with a valid token for that participant: their own files;
- the creator: files for their own project only, once the order is paid, consent is recorded, and the file is
  available;
- an admin: any verified file;
- nobody: unverified, superseded (creator), or deleted files.

Never log an object key or a signed URL, never attach media to an email, and never put personal media in
the public bucket.
