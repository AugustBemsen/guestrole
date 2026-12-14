# API patterns (GR-52)

How to add an endpoint, its Bruno request and its hook. Written for people and coding agents; the README's
"Adding a resource" has the step list, this page has the rules and the reasons.

## Three kinds of endpoint

| Kind                         | Use it for                                                    | Example                                 |
| ---------------------------- | ------------------------------------------------------------- | --------------------------------------- |
| Public CRUD read (`@Crud()`) | Lists anyone may browse and filter                            | `GET /api/creators`                     |
| Owner read                   | The signed-in creator's own rows                              | `GET /api/projects`, `/creators/me/...` |
| Business action              | Anything that changes state with rules (publish, checkout...) | `POST /api/projects/:projectId/publish` |

There are no generic CRUD writes. A change goes through a business action with its own DTO.

### Public CRUD read

```ts
@Crud({
  model: { type: Creator },
  routes: { only: ['getManyBase', 'getOneBase'] },     // always an explicit list
  query: {
    allow: ['id', 'slug', 'displayName', ...],          // what a client may select, filter and sort
    exclude: ['userId', 'stripeAccountId', ...],        // private columns, also `select: false` on the entity
    join: {},                                           // relations a client may join (allow-list)
    sort: [{ field: 'createdAt', order: 'DESC' }],
  },
})
@Controller('creators')
export class CreatorsController implements CrudController<Creator> {
  constructor(public readonly service: CreatorsService) {}
}
```

The global config (`common/crud.config.ts`) adds, for every `@Crud()` controller:

- `limit` defaults to 25 and is capped at 100; responses are always paginated
  (`data`, `count`, `total`, `page`, `pageCount`).
- `CrudFieldGuardInterceptor` on both read routes:
  - `filter`, `or`, `s` (JSON search, any depth) and `sort` on a column outside `allow` (or inside `exclude`,
    or on a relation that isn't joined) answer 400. Otherwise a client could learn a private value by
    elimination.
  - Each filter value is checked against its column's type (`common/crud-values.ts`): UUID, ISO date,
    boolean, whole number in range, finite number, known enum value. Text operators (`$cont`, `$starts`,
    `$eqL`...) work on text columns only; jsonb columns take `$isnull` / `$notnull` only. `$in` takes 1 to 100
    values, `$between` exactly two. A bad value is a 400 with the reason, never a 500.
  - Negative or fractional `limit`, `offset` and `page` answer 400. `include_deleted` answers 400:
    soft-deleted rows (closed accounts) are never public.
  - LIKE values are literal (`$cont||50%` matches "50%", not everything) and `…L` operators compare
    lowercase on both sides.
- `AppExceptionFilter` maps any Postgres data exception (SQLSTATE class 22) that slips past validation to a
  400 `Invalid input` (logged as a warning, no admin alert) and unique violations to 409.

Operators are one shared enum, `CrudOperator` in `@guestrole/shared` (re-exported by `@guestrole/api-client`),
with the groups the API checks (`CRUD_LIKE_OPERATORS`, `CRUD_TEXT_OPERATORS`, `CRUD_LIST_OPERATORS`...). Web,
studio and admin code write `CrudOperator.ContL`, never a `'$contL'` string. The array operators of the library
(`$contArr`, `$intersectsArr`) are not in it and answer 400.

Note `s` replaces `filter` and `or` entirely (library behaviour). Web code should send one or the other.

A CRUD controller never scopes by a value from the query. If a list must show only the caller's rows, it is
an owner read, not a CRUD route.

### Owner read

A plain Nest handler behind `CreatorAuthGuard`. The creator comes from the JWT through `@CurrentUser()`,
never from a path, query or body value, and the service filters by it in SQL:

```ts
@UseGuards(CreatorAuthGuard)
@Controller('projects')
export class ProjectsController {
  @Get(':projectId')
  get(@CurrentUser() user: SessionUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.editor.get(user.creator.id, projectId);
  }
}
```

Another creator's id answers 404, not 403, so ids can't be probed. Every owner read has an e2e test that
signs in as a second creator and expects the 404.

### Business action

An explicit controller method with a DTO (`class-validator` on every field, `@StrictBoolean()` plus
`@IsBoolean()` on booleans, `ParseUUIDPipe` on ids). The controller stays thin; the service owns the rules,
locks rows in a fixed order and returns 409 with a code (`InvalidTransition`, ...) when the state doesn't
allow the action. Side effects (emails) go through `domain_events` and run after commit.

## Bruno

Every endpoint has a request in `bruno/<module>/` with a `tests` block, in the same PR. Auth is set once on
the collection from the environment. Show the useful query params (`fields`, `filter`, `sort`, paging) and
at least one failure (400/401/404/409). `pnpm api:test` runs the collection against a local API and runs in
CI. No Swagger or OpenAPI.

## Types and hooks

- Response and input types go in `packages/types`.
- Hooks go in `packages/queries/src/<module>.ts`, one per endpoint (`useCreators`, `useProject`,
  `usePublishProject`...). Query keys live in `packages/queries/src/keys.ts`; a mutation invalidates every
  key whose data it changes.
- Hooks call `apiClient` from `@guestrole/api-client`. CRUD query strings come from
  `crudQueryString(query)` (typed `CrudQuery<T>` built on `RequestQueryBuilder`): web code never writes
  `filter=` by hand. Passing `fields` narrows the result type to those fields plus `id`.
- Components use hooks only, never `fetch` or axios. Zustand holds UI state (toggles, open panels), never
  server data.

`apps/web/src/features/creators/` is the reference: `creators-page.tsx` uses `useCreators` with field
selection and a filter driven by a Zustand toggle; `creators-page.test.tsx` renders it against a mocked API
(MSW) and checks the exact query string sent.

## Tests to write for a new endpoint

- Happy path and the response shape.
- Validation: missing, wrong-typed, too long, negative, NUL bytes, unknown fields.
- Auth: no token, expired token, another creator's resource (404).
- State: each action in each state it must refuse (409 with the code).
- Repeats: the same request twice (idempotent or 409, never a duplicate row or email).
- Races for anything that sells or counts (see `test/harness/`).
