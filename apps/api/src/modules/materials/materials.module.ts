import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { CreatorMaterialsController } from './creator-materials.controller';
import { CreatorMaterialsService } from './creator-materials.service';
import { MaterialExportsService } from './material-exports.service';
import { MaterialsController } from './materials.controller';
import { MediaService } from './media.service';
import { ReplacementsService } from './replacements.service';

@Module({
  imports: [StorageModule],
  controllers: [MaterialsController, CreatorMaterialsController],
  providers: [MediaService, CreatorMaterialsService, MaterialExportsService, ReplacementsService],
  exports: [MediaService, CreatorMaterialsService, ReplacementsService],
})
export class MaterialsModule {}
