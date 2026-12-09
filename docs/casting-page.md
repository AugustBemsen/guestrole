# Public casting pages (GR-11)

What fans see from the creator's shared link. No account, read only. Web routes and the API behind them:

| Web page                               | API                                                          |
| -------------------------------------- | ------------------------------------------------------------ |
| F02 `/{slug}`                          | `GET /api/public/creators/:slug`                             |
| F01 `/{slug}/{shortId}`                | `GET /api/public/creators/:slug/projects/:shortId`           |
| F03 `/{slug}/{shortId}/roles/{roleId}` | `GET /api/public/creators/:slug/projects/:shortId/roles/:id` |

`shortId` is the project's public id (`projects.short_id`, 8 random base62 characters from the `gen_short_id()`
database default, unique; Q3 default). The project's UUID never appears in a fan link. Checkout's cancel URL and the
`castingPath` in order status and emails use the same form (`rolePagePath`, `castingPagePath` in
`creators/slug.ts`).

## Rules

- Only `casting_open`, `in_production`, `released` and `cancelled` projects are visible. Drafts, deleted projects,
  deleted roles, deleted creators, unknown slugs and a project under another creator's slug answer 404 `not_found`.
- An old slug (GR-7 `creator_slug_history`) still answers. `creator.slug` is the current one: when it differs from
  the URL, the web app replaces the URL (a client-side redirect).
- `variant`: `open`, `sold_out` (no spot left on any role), `in_production` (also a casting_open project past its
  closing time, before the deadline job moves it), `released` (no public Watch Video link, Q12), `cancelled`.
- Spots left per role = available spots plus reservations whose hold has run out (the sweep frees them shortly),
  which equals total minus sold minus unexpired reservations. `purchasable` = variant `open` and a spot left.
- F03 adds description, promised appearance, `slots` (the selfie, the optional standard angles, then the creator's
  extra slots) and `consent.items` (the F04 checkboxes in order: training only when the project allows model
  training, voice only for roles with a required voice slot) with the role's consent version.
- `giftable` = env `GIFTS_ENABLED` and `purchasable`. Off until Mystery Gifting (GR-29).
- Only public columns are selected; participants and orders are never read, only spot counts.
- `Cache-Control: public, max-age=10` (availability is at most 10 seconds old). 300 requests a minute per IP.

## Web

Types in `@guestrole/types` (`PublicCreatorPage`, `PublicCastingPage`, `PublicRolePage`, `CastingVariant`). Hooks in
`@guestrole/queries`: `usePublicCreator`, `useCastingPage`, `usePublicRole` (10 second stale time, no retry on 404).
The page itself renders server side with Open Graph tags from `project.title`, `project.description` and
`project.artworkUrl`.
