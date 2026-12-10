import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RolesModule } from '../roles/roles.module';
import { StorageModule } from '../storage/storage.module';
import { Project } from './entities/project.entity';
import { ProjectDeadlineJob } from './project-deadline.job';
import { ProjectEditorService } from './project-editor.service';
import { ProjectLifecycleService } from './project-lifecycle.service';
import { ProjectsController } from './projects.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Project]), RolesModule, StorageModule],
  controllers: [ProjectsController],
  providers: [ProjectLifecycleService, ProjectDeadlineJob, ProjectEditorService],
  exports: [ProjectLifecycleService],
})
export class ProjectsModule {}
