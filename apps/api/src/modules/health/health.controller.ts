import { SkipThrottle } from '@nestjs/throttler';
import { Controller, Get, Res } from '@nestjs/common';
import { HealthCheck, HealthCheckService, TypeOrmHealthIndicator } from '@nestjs/terminus';
import type { Response } from 'express';
import { HeartbeatService } from '../ops/heartbeat.service';

// Webhooks retry in bursts and health checks poll: no rate limit (GR-34).
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
    private readonly heartbeats: HeartbeatService,
  ) {}

  @Get()
  @HealthCheck()
  check() {
    return this.health.check([() => this.db.pingCheck('database')]);
  }

  /**
   * Which build is answering (GR-35), so the deploy workflow can wait for the new release before its smoke test.
   * Railway and Render set the commit themselves; RELEASE_COMMIT overrides both. Null when unknown (local).
   */
  @Get('version')
  version() {
    const env = process.env;
    return {
      commit: env.RELEASE_COMMIT || env.RAILWAY_GIT_COMMIT_SHA || env.RENDER_GIT_COMMIT || null,
      stripeMode: (env.STRIPE_SECRET_KEY ?? '').includes('_live_') ? 'live' : 'test',
    };
  }

  /**
   * Scheduled jobs (GR-23). 503 when a monitored job has not run successfully
   * within its threshold, so an uptime monitor on this URL alerts. With jobs
   * disabled on this instance it always answers 200.
   */
  @Get('jobs')
  async jobs(@Res({ passthrough: true }) res: Response) {
    if (process.env.JOBS_ENABLED === 'false') return { enabled: false, jobs: [] };
    const jobs = await this.heartbeats.status();
    if (jobs.some((j) => j.stale)) res.status(503);
    return { enabled: true, jobs };
  }
}
