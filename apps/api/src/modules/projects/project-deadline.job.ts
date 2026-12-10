import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { ProjectStatus } from '@guestrole/shared';
import { LessThanOrEqual, Repository } from 'typeorm';
import { HeartbeatService } from '../ops/heartbeat.service';
import { CastingCloseService } from './casting-close.service';
import { Project } from './entities/project.entity';

/**
 * Closes casting at `closes_at` (GR-23). Uses the same close as the creator's
 * Finish casting button, so a race between the two is a no-op. Runs every
 * minute (the ticket asks for at most 5) and records a heartbeat; the
 * watchdog and GET /api/health/jobs alert after 20 minutes without a good run.
 * Checkout also refuses after `closes_at`, so a dead job can't extend sales.
 */
@Injectable()
export class ProjectDeadlineJob {
  private readonly logger = new Logger(ProjectDeadlineJob.name);

  constructor(
    @InjectRepository(Project) private readonly projects: Repository<Project>,
    private readonly close: CastingCloseService,
    private readonly heartbeats: HeartbeatService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'project-deadlines' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.heartbeats.track('project-deadlines', () => this.run());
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
        if ((await this.close.finish(id, 'deadline')).changed) closed++;
      } catch (err) {
        this.logger.error(`finishCasting failed for project ${id}`, err as Error);
      }
    }
    if (closed) this.logger.log(`Closed casting on ${closed} project(s) at their deadline`);
    return closed;
  }
}
