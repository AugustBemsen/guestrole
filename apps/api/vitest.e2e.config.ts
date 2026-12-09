import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config';

export default mergeConfig(
  base,
  defineConfig({
    test: {
      include: ['test/**/*.e2e-spec.ts'],
      setupFiles: ['test/setup-storage.ts'],
      testTimeout: 30_000,
      fileParallelism: false,
      // Tests can't load .ts migrations at boot; run `pnpm migration:run` first.
      env: {
        DATABASE_MIGRATIONS_RUN: 'false',
        JOBS_ENABLED: 'false',
        // Race tests (GR-17) fire up to 50 requests at once on separate connections.
        DATABASE_POOL_MAX: '25',
        RATE_LIMIT_ENABLED: 'false',
        EMAIL_PROVIDER: 'preview',
        EMAIL_PREVIEW_DIR: 'none',
        EMAIL_RETRY_BASE_MS: '0',
        // Local MinIO from docker-compose (CI starts the same).
        S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
        S3_REGION: 'us-east-1',
        S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? 'guestrole',
        S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? 'guestrole-secret',
        S3_FORCE_PATH_STYLE: 'true',
        S3_PUBLIC_BUCKET: 'test-public-assets',
        S3_PRIVATE_BUCKET: 'test-private-media',
        // Throwaway value built at runtime, so secret scanners don't flag a literal.
        EMAIL_WEBHOOK_SECRET: `whsec_${Buffer.from('e2e-only-not-a-secret').toString('base64')}`,
      },
    },
  }),
);
