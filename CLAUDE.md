# GuestRole

MVP monorepo. Read README.md first: layout, commands, and the CRUD convention live there.

## Rules

- REST only (no GraphQL). New resources follow "Adding a resource" in the README: entity + `@Crud()` controller,
  TypeORM migration, then `pnpm api:generate` and commit `packages/api-client`.
- Entities double as DTOs. `class-validator`, `class-transformer` and `@ApiProperty` decorators on entity fields are
  load-bearing; don't remove them.
- Import `./common/crud.setup` before anything that loads a `@Crud()` controller (main.ts, scripts, tests already do).
- Schema changes only through migrations in `apps/api/migrations`. Never enable `synchronize`.
- Controllers stay thin; logic goes in services.
- Web: fetch through the generated hooks in `@guestrole/api-client`, never raw `fetch`. Zustand is for UI state only.
- Never edit `packages/api-client/src/generated` or `openapi.json` by hand.
- Money is integer minor units plus a currency. No floats.
- No secrets in source. New env vars go in `.env.example` and `turbo.json`.

## Checks before a PR

`pnpm format:check && pnpm build && pnpm lint && pnpm typecheck && pnpm test`, and `pnpm test:e2e` with Postgres up.
