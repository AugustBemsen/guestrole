import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JobHeartbeat } from './job-heartbeat.entity';
import { isStale, MONITORED_JOBS, type MonitoredJob } from './heartbeat';

export interface JobStatus {
  job: MonitoredJob;
  lastRunAt: string | null;
  lastOkAt: string | null;
  stale: boolean;
}

const STARTED_AT = new Date();

/**
 * Job heartbeats (GR-23). Jobs wrap their run in `track`; a watchdog logs an
 * ALERT for any stale job every 5 minutes, and GET /api/health/jobs answers
 * 503 so an uptime monitor alerts even if this whole process's scheduler died.
 */
@Injectable()
export class HeartbeatService {
  private readonly logger = new Logger(HeartbeatService.name);

  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async track<T>(job: MonitoredJob, run: () => Promise<T>): Promise<T> {
    const repo = this.db.getRepository(JobHeartbeat);
    await repo.upsert({ job, lastRunAt: new Date() }, ['job']);
    try {
      const result = await run();
      await repo.update(job, { lastOkAt: new Date(), lastError: null });
      return result;
    } catch (err) {
      await repo.update(job, { lastError: (err as Error).message.slice(0, 500) });
      throw err;
    }
  }

  async status(now = new Date()): Promise<JobStatus[]> {
    const rows = await this.db.getRepository(JobHeartbeat).find();
    return (Object.keys(MONITORED_JOBS) as MonitoredJob[]).map((job) => {
      const row = rows.find((r) => r.job === job);
      return {
        job,
        lastRunAt: row?.lastRunAt.toISOString() ?? null,
        lastOkAt: row?.lastOkAt?.toISOString() ?? null,
        stale: isStale(row?.lastOkAt ?? null, now, MONITORED_JOBS[job], STARTED_AT),
      };
    });
  }

  @Cron(CronExpression.EVERY_5_MINUTES, { name: 'job-watchdog' })
  async watchdog(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    for (const s of await this.status()) {
      if (s.stale)
        this.logger.error(
          `ALERT job ${s.job} has not run successfully since ${s.lastOkAt ?? 'start'}`,
        );
    }
  }
}
