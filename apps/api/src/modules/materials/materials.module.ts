import { Module } from '@nestjs/common';
import { EmailsModule } from '../emails/emails.module';
import { StorageModule } from '../storage/storage.module';
import { CleanupJob } from './cleanup.job';
import { CreatorMaterialsController } from './creator-materials.controller';
import { CreatorMaterialsService } from './creator-materials.service';
import { MALWARE_SCAN_CONFIG, malwareScanConfigFromEnv } from './malware/malware-scan.config';
import { MalwareScanJob } from './malware/malware-scan.job';
import { MaterialExportsService } from './material-exports.service';
import { MaterialsController } from './materials.controller';
import { MediaService } from './media.service';
import { ReplacementsService } from './replacements.service';

@Module({
  imports: [StorageModule, EmailsModule],
  controllers: [MaterialsController, CreatorMaterialsController],
  providers: [
    { provide: MALWARE_SCAN_CONFIG, useFactory: () => malwareScanConfigFromEnv() },
    MediaService,
    CreatorMaterialsService,
    MaterialExportsService,
    ReplacementsService,
    CleanupJob,
    MalwareScanJob,
  ],
  exports: [MediaService, CreatorMaterialsService, ReplacementsService, MalwareScanJob],
})
export class MaterialsModule {}
