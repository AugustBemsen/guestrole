# GuestRole

Monorepo for the GuestRole MVP: a NestJS REST API, a React web app, shared types and TanStack Query hooks, and a Bruno collection documenting the API.

| Path                  | What                                                                                                                                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`            | NestJS 12 REST API, TypeORM + PostgreSQL, `@dataui/crud` for filterable CRUD endpoints                                                                                                              |
| `apps/web`            | React 19 + Vite, TanStack Router and Query, Zustand for UI state, Tailwind v4                                                                                                                       |
| `packages/types`      | Hand-written request and response types shared by the apps (`Creator`, `Paginated<T>`)                                                                                                              |
| `packages/api-client` | Axios `apiClient`, `ApiError`, and `crudQueryString()` for `@dataui/crud` query params                                                                                                              |
| `packages/queries`    | Hand-written TanStack Query hooks and query keys (`useCreators`, `useCreator`, …)                                                                                                                   |
| `packages/emails`     | React Email templates and `renderEmail()` (ids from the Email Reference: `C-E01`, `F01`, …)                                                                                                         |
| `packages/ui`         | Design system for every app: tokens (`theme.css`), fonts, icons and shared React components. Rules in its README                                                                                    |
| `packages/shared`     | Domain enums and product defaults used by the API and web (`ProjectStatus`, `config`)                                                                                                               |
| `packages/config`     | Shared tsconfig, ESLint and Prettier presets                                                                                                                                                        |
| `docs/`               | Start with `architecture.md` (stack, request paths) and `decisions.md` (decision log, open questions); `schema.md` (tables and the rules the database enforces), `storage.md` (buckets, media flow) |
|                       | `deploy.md` (production), `beta-checklist.md` (running the beta), `go-live.md` (live money)                                                                                                         |
| `bruno/`              | [Bruno](https://www.usebruno.com) collection: the API's docs and runnable requests                                                                                                                  |

Tooling: pnpm workspaces + Turborepo, Node 24 (`.nvmrc`, works on 22.12+), Postgres 16 in Docker.

## Getting started

```bash
corepack enable pnpm   # once per machine
cp .env.example .env   # local settings, read by the API and the TypeORM CLI
pnpm install
pnpm db:up             # Postgres 16 on :5432 and MinIO (S3) on :9000, console :9001
pnpm dev               # API on :3000, web on :5173
```

Open http://localhost:5173. The web app calls the API through Vite's `/api` proxy, so there is no CORS setup in dev.

- Health check: http://localhost:3000/api/health
- API docs: open the `bruno/` folder in Bruno and pick the **Local** environment.

The API runs pending migrations on boot (`DATABASE_MIGRATIONS_RUN=true`).

Until the first production deploy the schema is one migration, `apps/api/migrations/1796777000000-Baseline.ts`,
and a change to the schema regenerates it (steps in "Adding a resource"). A local database built from an
older version of it will not update: drop and recreate it (`pnpm db:down -v && pnpm db:up`), then `pnpm db:migrate`.

## Commands

```bash
pnpm dev | dev:api | dev:web
pnpm build
pnpm lint && pnpm typecheck
pnpm test                    # unit tests (Vitest)
pnpm test:e2e                # API e2e against the local Postgres; run pnpm db:migrate first
pnpm db:migrate              # apply migrations
pnpm db:seed                 # demo creator, draft project and two roles (safe to re-run)
pnpm db:migration:generate migrations/<Name>   # diff entities against the DB into apps/api/migrations
pnpm api:test                # run the Bruno collection against the running API (pnpm dev)
pnpm ledger:reconcile --project <id>  # compare a project's ledger with Stripe (read only; exit 1 on differences)
ADMIN_PASSWORD=… pnpm admin:create --email <email>  # create an admin (or set a new password); see docs/admin.md
API_URL=… WEB_URL=… node scripts/smoke.mjs  # read-only production smoke check; see docs/deploy.md
pnpm format | format:check
```

## Filterable REST (the CRUD convention)

Every resource is an entity plus a `@Crud()` controller (see `apps/api/src/modules/creators`). That gives `GET/POST /api/<resource>` and `GET/PATCH/DELETE /api/<resource>/:id` (soft delete, plus `PATCH /:id/recover`), with query params so clients fetch only what they need:

| Param                     | Example                                  |
| ------------------------- | ---------------------------------------- |
| `fields`                  | `?fields=id,handle`                      |
| `filter` (AND, repeat it) | `?filter=isActive\|\|$eq\|\|true`        |
| `or`                      | `?or=handle\|\|$cont\|\|ad`              |
| `sort`                    | `?sort=createdAt,DESC`                   |
| `join`                    | `?join=owner&join=owner.profile`         |
| `limit`, `page`, `offset` | `?limit=10&page=2` (max 100, default 25) |
| `s` (JSON search)         | `?s={"handle":{"$starts":"a"}}`          |

Operators: `$eq $ne $gt $lt $gte $lte $starts $ends $cont $excl $in $notin $isnull $notnull $between`, plus case-insensitive `…L` variants (`$contL`). List responses are always paginated: `{ data, count, total, page, pageCount }`.

On the web side, the hooks in `@guestrole/queries` take a typed query and build the string with `crudQueryString()`. The result type narrows to the fields you asked for:

```ts
const creators = useCreators({
  fields: ['displayName', 'handle'],
  filter: [{ field: 'isActive', operator: '$eq', value: true }],
  sort: [{ field: 'createdAt', order: 'DESC' }],
});
```

## Adding a resource

1. Create `apps/api/src/modules/<name>/` with `<name>.entity.ts` (extend `BaseEntity`), a service extending `TypeOrmCrudService`, a `@Crud()` controller and a module. Register the module in `app.module.ts`.
2. Entities double as DTOs: add `class-validator` decorators with `CrudValidationGroups` (`CREATE` / `UPDATE`) on each writable field. Read-only fields get no validators, so the ValidationPipe rejects them in request bodies.
3. Regenerate the baseline against an empty database: delete `apps/api/migrations/1796777000000-Baseline.ts`, run
   `pnpm db:migration:generate migrations/Baseline`, rename the file and class back to `1796777000000`, keep the
   header and the hand-written parts (gen_short_id, UNLOGGED rate_limits), and review the SQL. No separate migration
   files until the first production deploy. Never use `synchronize`.
4. Add its types to `packages/types` and its hooks and query keys to `packages/queries`.
5. Add its requests to `bruno/<name>/` (with a test block each), and run `pnpm api:test`.

Custom (non-CRUD) routes go on the same controller as normal Nest handlers; keep controllers thin and put logic in the service.

## Conventions

- Server state lives in TanStack Query, through the hooks in `@guestrole/queries`. Zustand is only for UI state (filters, toggles, open panels).
- No Swagger. The Bruno collection is the API's documentation: update it in the same PR as the endpoint.
- Columns are `snake_case` in Postgres and `camelCase` in TypeScript (`SnakeNamingStrategy`).
- Money is integer minor units (cents) with a currency column, never floats. Product defaults (minimum price, commission) live in `packages/shared/src/config.ts`.
- Read routes only expose the columns in `query.allow`, and private columns go in `query.exclude` (and `select: false` on the entity). A shared interceptor rejects `filter`, `or`, `s` and `sort` on any column the controller does not allow, type-checks every filter value (a bad value is a 400, never a 500) and refuses `include_deleted`. Full rules and the endpoint checklist: [docs/api-patterns.md](docs/api-patterns.md).
- Emails: send with `EmailService.send({ template, to, data, idempotencyKey })` only. The key (for example `order:{id}:F01`) makes retries safe; the table stores a hash of the address, never the address. Side effects of a state change go through `domain_events` and are sent after commit (`EmailOutboxJob`). Preview templates with `pnpm --filter @guestrole/emails dev`.
- Stripe webhooks: the app is created with `rawBody: true`, so a webhook controller can read `req.rawBody` to verify the signature.
- Env vars: add new ones to `.env.example`, and to `turbo.json` (`passThroughEnv` for `dev`, `env` for build-time `VITE_*`).
- Branches are `<surface>/GR-<n>-<slug>` and PR titles start with the task ID, per the Notion board.
