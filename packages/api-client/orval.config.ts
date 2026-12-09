import { defineConfig } from 'orval';

// openapi.json is written by `pnpm api:generate` at the repo root (it boots the API).
export default defineConfig({
  guestrole: {
    input: { target: './openapi.json' },
    output: {
      mode: 'tags-split',
      target: './src/generated/endpoints',
      schemas: './src/generated/model',
      client: 'react-query',
      httpClient: 'fetch',
      clean: true,
      override: {
        mutator: { path: './src/fetcher.ts', name: 'apiFetch' },
        query: { signal: true },
      },
    },
  },
});
