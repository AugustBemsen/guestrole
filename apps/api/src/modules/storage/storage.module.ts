import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import { STORAGE_CONFIG, storageConfigFromEnv } from './storage.config';
import { StorageService } from './storage.service';

@Module({
  providers: [
    { provide: STORAGE_CONFIG, useFactory: () => storageConfigFromEnv() },
    StorageService,
  ],
  exports: [StorageService],
})
export class StorageModule implements OnModuleInit {
  constructor(private readonly storage: StorageService) {}

  /** Local MinIO convenience; production buckets are created in the provider console. */
  async onModuleInit() {
    if (process.env.STORAGE_CREATE_BUCKETS !== 'true') return;
    try {
      await this.storage.ensureBuckets();
    } catch (err) {
      new Logger('Storage').warn(`Could not create buckets: ${(err as Error).message}`);
    }
  }
}
