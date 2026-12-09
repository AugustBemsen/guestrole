import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { CASTING_CONFIG, castingConfigFromEnv } from './casting.config';
import { CastingController } from './casting.controller';
import { CastingService } from './casting.service';

@Module({
  imports: [StorageModule],
  controllers: [CastingController],
  providers: [
    { provide: CASTING_CONFIG, useFactory: () => castingConfigFromEnv() },
    CastingService,
  ],
  exports: [CASTING_CONFIG],
})
export class CastingModule {}
