import 'reflect-metadata';
import './common/crud.setup';

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildOpenApiDocument, createApp } from './app';

/**
 * Writes packages/api-client/openapi.json, which Orval turns into typed
 * TanStack Query hooks. Boots the real app (needs Postgres up) so the spec
 * is exactly what the API serves.
 */
async function main() {
  const app = await createApp();
  await app.init();
  const out = join(__dirname, '..', '..', '..', 'packages', 'api-client', 'openapi.json');
  writeFileSync(out, JSON.stringify(buildOpenApiDocument(app), null, 2) + '\n');
  console.log(`Wrote ${out}`);
  await app.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
