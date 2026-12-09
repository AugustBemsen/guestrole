# GuestRole

Monorepo for the GuestRole MVP: a NestJS REST API, a React web app, and a typed API client generated from the API's OpenAPI spec.

| Path                  | What                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------- |
| `apps/api`            | NestJS 12 REST API, TypeORM + PostgreSQL, `@dataui/crud` for filterable CRUD endpoints    |
| `apps/web`            | React 19 + Vite, TanStack Router and Query, Zustand for UI state, Tailwind v4             |
| `packages/api-client` | Orval-generated TanStack Query hooks and types (`useListCreators`, `useCreateCreator`, …) |
| `packages/config`     | Shared tsconfig, ESLint and Prettier presets                                              |

Tooling: pnpm workspaces + Turborepo, Node 24 (`.nvmrc`, works on 22.12+), Postgres 16 in Docker.

## Getting started

```bash
corepack enable pnpm   # once per machine
cp .env.example .env   # local settings, read by the API and the TypeORM CLI
pnpm install
pnpm db:up             # Postgres 16 on localhost:5432
pnpm dev               # API on :3000, web on :5173
```

Open http://localhost:5173. The web app calls the API through Vite's `/api` proxy, so there is no CORS setup in dev.

- Health check: http://localhost:3000/api/health
- Swagger UI (only when `DEV_MODE=true`): http://localhost:3000/api/docs

The API runs pending migrations on boot (`DATABASE_MIGRATIONS_RUN=true`).

## Commands

```bash
pnpm dev | dev:api | dev:web
pnpm build
pnpm lint && pnpm typecheck
pnpm test                    # unit tests (Vitest)
pnpm test:e2e                # API e2e against the local Postgres; run pnpm db:migrate first
pnpm db:migrate              # apply migrations
pnpm db:migration:generate migrations/<Name>   # diff entities against the DB into apps/api/migrations
pnpm api:generate            # boot the API, write openapi.json, regenerate packages/api-client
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

On the web side, build params with `crudQuery()` from the api-client:

```ts
const creators = useListCreators(
  crudQuery<Creator>({
    fields: ['displayName', 'handle'],
    filter: [['isActive', '$eq', true]],
    sort: [['createdAt', 'DESC']],
  }),
);
```

## Adding a resource

1. Create `apps/api/src/modules/<name>/` with `<name>.entity.ts` (extend `BaseEntity`), a service extending `TypeOrmCrudService`, a `@Crud()` controller and a module. Register the module in `app.module.ts`.
2. Entities double as DTOs: add `class-validator` decorators with `CrudValidationGroups` (`CREATE` / `UPDATE`) and `@ApiProperty` on each writable field. Read-only fields carry `readOnly: true` and no validators; the ValidationPipe rejects unknown fields.
3. `pnpm db:migration:generate migrations/Add<Name>` and review the SQL. Never use `synchronize`.
4. `pnpm api:generate` and commit `packages/api-client` (CI fails if it is stale).

Custom (non-CRUD) routes go on the same controller as normal Nest handlers; keep controllers thin and put logic in the service.

## Conventions

- Server state lives in TanStack Query (generated hooks). Zustand is only for UI state (filters, toggles, open panels).
- Columns are `snake_case` in Postgres and `camelCase` in TypeScript (`SnakeNamingStrategy`).
- Money will be integer minor units with a currency column, never floats.
- Stripe webhooks: the app is created with `rawBody: true`, so a webhook controller can read `req.rawBody` to verify the signature.
- Env vars: add new ones to `.env.example`, and to `turbo.json` (`passThroughEnv` for `dev`, `env` for build-time `VITE_*`).
- Branches are `<surface>/GR-<n>-<slug>` and PR titles start with the task ID, per the Notion board.
