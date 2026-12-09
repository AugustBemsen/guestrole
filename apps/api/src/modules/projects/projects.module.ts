import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailsModule } from '../emails/emails.module';
import { PaymentsModule } from '../payments/payments.module';
import { StripeModule } from '../stripe/stripe.module';
import { RolesModule } from '../roles/roles.module';
import { StorageModule } from '../storage/storage.module';
import { Project } from './entities/project.entity';
import { CastingCloseService } from './casting-close.service';
import { CreatorHomeController } from './creator-home.controller';
import { CreatorHomeService } from './creator-home.service';
import { ProjectCancelService } from './project-cancel.service';
import { ProjectDeadlineJob } from './project-deadline.job';
import { ProjectRemindersJob } from './project-reminders.job';
import { ProjectEditorService } from './project-editor.service';
import { ProjectLifecycleService } from './project-lifecycle.service';
import { ProjectReleaseService } from './project-release.service';
import { ProjectsHistoryService } from './projects-history.service';
import { EarningsModule } from '../earnings/earnings.module';
import { ProjectsController } from './projects.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Project]),
    RolesModule,
    StorageModule,
    EmailsModule,
    StripeModule,
    PaymentsModule,
    EarningsModule,
  ],
  controllers: [ProjectsController, CreatorHomeController],
  providers: [
    ProjectLifecycleService,
    ProjectDeadlineJob,
    ProjectRemindersJob,
    ProjectEditorService,
    CreatorHomeService,
    CastingCloseService,
    ProjectCancelService,
    ProjectReleaseService,
    ProjectsHistoryService,
  ],
  exports: [ProjectLifecycleService, CastingCloseService, ProjectCancelService],
})
export class ProjectsModule {}
