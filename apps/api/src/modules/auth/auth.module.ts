import { AccountController } from './account.controller';
import { AccountDeletionService } from './account-deletion.service';
import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Request } from 'express';
import { EmailsModule } from '../emails/emails.module';
import { AUTH_CONFIG, type AuthConfig, authConfigFromEnv } from './auth.config';
import { AuthController } from './auth.controller';
import { CreatorAuthGuard } from './auth.guard';
import { AuthService } from './auth.service';

const config = authConfigFromEnv();

@Global()
@Module({
  imports: [
    EmailsModule,
    JwtModule.register({ secret: config.jwtSecret, signOptions: { algorithm: 'HS256' } }),
    ThrottlerModule.forRoot({
      // Off in tests and when explicitly disabled; counts are in memory (one API instance for the beta).
      skipIf: () => process.env.RATE_LIMIT_ENABLED === 'false',
      throttlers: [
        { name: 'default', limit: 100, ttl: 60_000 },
        {
          name: 'login',
          limit: 10,
          ttl: 15 * 60_000,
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
  ],
  controllers: [AuthController, AccountController],
  providers: [
    { provide: AUTH_CONFIG, useValue: config satisfies AuthConfig },
    AuthService,
    AccountDeletionService,
    CreatorAuthGuard,
  ],
  exports: [AUTH_CONFIG, AuthService, CreatorAuthGuard],
})
export class AuthModule {}
