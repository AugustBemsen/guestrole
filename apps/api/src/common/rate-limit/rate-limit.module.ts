import { Global, Module } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import { PostgresThrottlerStorage } from './postgres-throttler.storage';
import { LOGIN_LIMIT } from './rate-limit.decorators';

const disabled = () => process.env.RATE_LIMIT_ENABLED === 'false';

/**
 * Rate limits for every route (GR-34). A global guard applies `default` (100 requests a minute per IP and route)
 * everywhere; routes tighten it with `@Throttle({ default: … })` or opt out with `@SkipThrottle()` (Stripe and
 * email webhooks, health). The `login` throttler (per IP and email) runs only on `@LoginRateLimit()` routes.
 * Counters live in Postgres (RATE_LIMIT_STORE=memory for one process only). RATE_LIMIT_ENABLED=false turns
 * every limit off (tests).
 */
@Global()
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [getDataSourceToken(), Reflector],
      useFactory: (db: DataSource, reflector: Reflector) => ({
        storage:
          process.env.RATE_LIMIT_STORE === 'memory' ? undefined : new PostgresThrottlerStorage(db),
        throttlers: [
          { name: 'default', limit: 100, ttl: 60_000, skipIf: disabled },
          {
            name: 'login',
            limit: 10,
            ttl: 15 * 60_000,
            skipIf: (ctx) =>
              disabled() ||
              !reflector.getAllAndOverride<boolean>(LOGIN_LIMIT, [
                ctx.getHandler(),
                ctx.getClass(),
              ]),
            // Per IP and email, so one attacker can't lock out every account from one IP budget.
            getTracker: (req: Record<string, unknown>) => {
              const r = req as unknown as Request;
              const email =
                typeof r.body?.email === 'string' ? r.body.email.trim().toLowerCase() : '';
              return `${r.ip}:${email}`;
            },
          },
        ],
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class RateLimitModule {}
