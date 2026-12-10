import { beforeAll } from 'vitest';
import { storageConfigFromEnv } from '../src/modules/storage/storage.config';
import { StorageService } from '../src/modules/storage/storage.service';

// Every e2e file gets the test buckets before it runs, whatever order the files run in. CI starts a fresh S3
// (moto) with no buckets, so a file that uploads must not depend on an earlier file having created them.
beforeAll(async () => {
  const storage = new StorageService(storageConfigFromEnv());
  await storage.ensureBuckets();
  storage.client.destroy();
});
