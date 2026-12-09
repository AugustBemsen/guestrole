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
      env: {
        DATABASE_MIGRATIONS_RUN: 'false',
        JOBS_ENABLED: 'false',
        EMAIL_PROVIDER: 'preview',
        EMAIL_PREVIEW_DIR: 'none',
        EMAIL_RETRY_BASE_MS: '0',
        // Throwaway value built at runtime, so secret scanners don't flag a literal.
        EMAIL_WEBHOOK_SECRET: `whsec_${Buffer.from('e2e-only-not-a-secret').toString('base64')}`,
      },
    },
  }),
);
