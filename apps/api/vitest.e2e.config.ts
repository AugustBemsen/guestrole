import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config';

export default mergeConfig(
  base,
  defineConfig({
    test: {
      include: ['test/**/*.e2e-spec.ts'],
      testTimeout: 30_000,
      fileParallelism: false,
      // Tests can't load .ts migrations at boot; run `pnpm migration:run` first.
      env: { DATABASE_MIGRATIONS_RUN: 'false', JOBS_ENABLED: 'false' },
    },
  }),
);
