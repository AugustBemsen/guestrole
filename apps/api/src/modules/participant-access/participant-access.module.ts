import { Module } from '@nestjs/common';
import { EmailsModule } from '../emails/emails.module';
import { MaterialsModule } from '../materials/materials.module';
import { StorageModule } from '../storage/storage.module';
import { UpdatesModule } from '../updates/updates.module';
import { CastLinkGuard } from './cast-link.guard';
import { CastLinkService } from './cast-link.service';
import { CastController } from './cast.controller';
import { CastService } from './cast.service';

/** Fan casting page behind a secure email link, /cast/{token} (GR-53). */
@Module({
  imports: [EmailsModule, MaterialsModule, StorageModule, UpdatesModule],
  controllers: [CastController],
  providers: [CastLinkService, CastLinkGuard, CastService],
  exports: [CastLinkService],
})
export class ParticipantAccessModule {}
