# GuestRole

MVP monorepo. Read README.md first: layout, commands, and the CRUD convention live there.

## Rules

- REST only (no GraphQL). New resources follow "Adding a resource" in the README: entity + `@Crud()` controller,
  TypeORM migration, types in `packages/types`, hooks in `packages/queries`, requests in `bruno/`.
- No Swagger or OpenAPI. When an endpoint is added or changed, update its Bruno request (with a test block) in the
  same PR.
- Entities double as DTOs. `class-validator` and `class-transformer` decorators on entity fields are load-bearing;
  don't remove them.
- Import `./common/crud.setup` before anything that loads a `@Crud()` controller (main.ts, scripts, tests already do).
- Schema changes only through migrations in `apps/api/migrations`. Never enable `synchronize`. Until the first
  production deploy there is one `Baseline` migration: regenerate it, don't add migration files (README).
- Controllers stay thin; logic goes in services.
- Design: every UI change follows the rules in `packages/ui/README.md` (design system). Tokens only (no raw hex,
  arbitrary sizes or Tailwind palette colours), shared components from `@guestrole/ui` before new markup, icons only
  via `<Icon>` (Material Symbols), patterns used twice move into `packages/ui`. Figma is the visual source; change
  tokens there first when the design changes.
- Web: fetch through the hooks in `@guestrole/queries` (built on `apiClient`), never raw `fetch` or axios in a
  component. Zustand is for UI state only.
- Money is integer minor units plus a currency. No floats.
- No secrets in source. New env vars go in `.env.example` and `turbo.json`.

## Checks before a PR

`pnpm format:check && pnpm build && pnpm lint && pnpm typecheck && pnpm test`, and `pnpm test:e2e` and `pnpm api:test` with Postgres and the API up.
