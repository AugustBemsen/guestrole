import { Module } from '@nestjs/common';
import { EmailsModule } from '../emails/emails.module';
import { StorageModule } from '../storage/storage.module';
import { UpdateDeliveryJob } from './update-delivery.job';
import { UpdateViewerService } from './update-viewer.service';
import { UpdatesController, UpdateViewerController } from './updates.controller';
import { UpdatesService } from './updates.service';

@Module({
  imports: [StorageModule, EmailsModule],
  controllers: [UpdatesController, UpdateViewerController],
  providers: [UpdatesService, UpdateViewerService, UpdateDeliveryJob],
  exports: [UpdatesService],
})
export class UpdatesModule {}
