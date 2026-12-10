import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { MaterialsController } from './materials.controller';
import { MediaService } from './media.service';

@Module({
  imports: [StorageModule],
  controllers: [MaterialsController],
  providers: [MediaService],
  exports: [MediaService],
})
export class MaterialsModule {}
