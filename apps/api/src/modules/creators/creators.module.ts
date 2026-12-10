import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailsModule } from '../emails/emails.module';
import { StorageModule } from '../storage/storage.module';
import { Creator } from './creator.entity';
import { CreatorsController } from './creators.controller';
import { CreatorsService } from './creators.service';
import { ProfileController } from './profile.controller';
import { ProfileService } from './profile.service';

@Module({
  imports: [TypeOrmModule.forFeature([Creator]), EmailsModule, StorageModule],
  // ProfileController first, so /creators/me/... is matched before the CRUD /creators/:id.
  controllers: [ProfileController, CreatorsController],
  providers: [CreatorsService, ProfileService],
  exports: [CreatorsService],
})
export class CreatorsModule {}
