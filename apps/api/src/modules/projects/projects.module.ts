import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailsModule } from '../emails/emails.module';
import { RolesModule } from '../roles/roles.module';
import { StorageModule } from '../storage/storage.module';
import { Project } from './entities/project.entity';
import { CreatorHomeController } from './creator-home.controller';
import { CreatorHomeService } from './creator-home.service';
import { ProjectDeadlineJob } from './project-deadline.job';
import { ProjectEditorService } from './project-editor.service';
import { ProjectLifecycleService } from './project-lifecycle.service';
import { ProjectsController } from './projects.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Project]), RolesModule, StorageModule, EmailsModule],
  controllers: [ProjectsController, CreatorHomeController],
  providers: [
    ProjectLifecycleService,
    ProjectDeadlineJob,
    ProjectEditorService,
    CreatorHomeService,
  ],
  exports: [ProjectLifecycleService],
})
export class ProjectsModule {}
