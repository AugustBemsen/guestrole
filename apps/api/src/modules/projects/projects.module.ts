import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Project } from './entities/project.entity';
import { ProjectDeadlineJob } from './project-deadline.job';
import { ProjectLifecycleService } from './project-lifecycle.service';

@Module({
  imports: [TypeOrmModule.forFeature([Project])],
  providers: [ProjectLifecycleService, ProjectDeadlineJob],
  exports: [ProjectLifecycleService],
})
export class ProjectsModule {}
