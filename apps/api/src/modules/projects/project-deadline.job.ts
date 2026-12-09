import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { ProjectStatus } from '@guestrole/shared';
import { LessThanOrEqual, Repository } from 'typeorm';
import { Project } from './entities/project.entity';
import { ProjectLifecycleService } from './project-lifecycle.service';

/**
 * Closes casting at `closes_at`. Uses the same finishCasting transition as the
 * creator's manual button, so a race between the two is a no-op.
 */
@Injectable()
export class ProjectDeadlineJob {
  private readonly logger = new Logger(ProjectDeadlineJob.name);

  constructor(
    @InjectRepository(Project) private readonly projects: Repository<Project>,
    private readonly lifecycle: ProjectLifecycleService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'project-deadlines' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.run();
  }

  async run(now = new Date()): Promise<number> {
    const due = await this.projects.find({
      select: { id: true },
      where: { status: ProjectStatus.CastingOpen, closesAt: LessThanOrEqual(now) },
      take: 100,
    });
    let closed = 0;
    for (const { id } of due) {
      try {
        if ((await this.lifecycle.finishCasting(id, 'deadline')).changed) closed++;
      } catch (err) {
        this.logger.error(`finishCasting failed for project ${id}`, err as Error);
      }
    }
    if (closed) this.logger.log(`Closed casting on ${closed} project(s) at their deadline`);
    return closed;
  }
}
