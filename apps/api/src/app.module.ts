import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppExceptionFilter } from './common/app-exception.filter';
import { RateLimitModule } from './common/rate-limit/rate-limit.module';
import { buildDataSourceOptions } from './database/database.config';
import { CheckoutModule } from './modules/checkout/checkout.module';
import { GiftsModule } from './modules/gifts/gifts.module';
import { CreatorsModule } from './modules/creators/creators.module';
import { ActionTokensModule } from './modules/auth/action-tokens.module';
import { AuthModule } from './modules/auth/auth.module';
import { EmailsModule } from './modules/emails/emails.module';
import { HealthModule } from './modules/health/health.module';
import { MaterialsModule } from './modules/materials/materials.module';
import { ParticipantAccessModule } from './modules/participant-access/participant-access.module';
import { ParticipantsModule } from './modules/participants/participants.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { CastingModule } from './modules/casting/casting.module';
import { OpsModule } from './modules/ops/ops.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { RolesModule } from './modules/roles/roles.module';
import { StripeModule } from './modules/stripe/stripe.module';
import { UpdatesModule } from './modules/updates/updates.module';
import { EarningsModule } from './modules/earnings/earnings.module';
import { AdminModule } from './modules/admin/admin.module';
import { LegalModule } from './modules/legal/legal.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Repo-root .env, shared by api and web.
      envFilePath: [join(process.cwd(), '.env'), join(process.cwd(), '..', '..', '.env')],
    }),
    TypeOrmModule.forRootAsync({
      useFactory: () => {
        const options = buildDataSourceOptions();
        return {
          ...options,
          // Tests run from .ts sources and migrate up front with the CLI instead.
          migrations: options.migrationsRun ? options.migrations : [],
        };
      },
    }),
    ScheduleModule.forRoot(),
    RateLimitModule,
    OpsModule,
    HealthModule,
    LegalModule,
    CreatorsModule,
    ProjectsModule,
    CastingModule,
    RolesModule,
    EmailsModule,
    ActionTokensModule,
    AuthModule,
    ParticipantsModule,
    ParticipantAccessModule,
    MaterialsModule,
    UpdatesModule,
    EarningsModule,
    StripeModule,
    CheckoutModule,
    GiftsModule,
    PaymentsModule,
    AdminModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AppExceptionFilter }],
})
export class AppModule {}
