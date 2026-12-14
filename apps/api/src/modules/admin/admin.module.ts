import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { authConfigFromEnv } from '../auth/auth.config';
import { ActionTokensModule } from '../auth/action-tokens.module';
import { CheckoutModule } from '../checkout/checkout.module';
import { EarningsModule } from '../earnings/earnings.module';
import { EmailsModule } from '../emails/emails.module';
import { GiftTokensModule } from '../gifts/gift-tokens.module';
import { MaterialsModule } from '../materials/materials.module';
import { ParticipantAccessModule } from '../participant-access/participant-access.module';
import { PaymentsModule } from '../payments/payments.module';
import { ProjectsModule } from '../projects/projects.module';
import { StripeModule } from '../stripe/stripe.module';
import { AdminController, AdminSessionController } from './admin.controller';
import { AdminAuditService } from './admin-audit.service';
import { AdminAuthService, AdminGuard } from './admin-auth';
import { AdminService } from './admin.service';

@Module({
  imports: [
    JwtModule.register({
      secret: authConfigFromEnv().jwtSecret,
      signOptions: { algorithm: 'HS256' },
      verifyOptions: { algorithms: ['HS256'] },
    }),
    ActionTokensModule,
    CheckoutModule,
    EarningsModule,
    EmailsModule,
    GiftTokensModule,
    MaterialsModule,
    ParticipantAccessModule,
    PaymentsModule,
    ProjectsModule,
    StripeModule,
  ],
  controllers: [AdminSessionController, AdminController],
  providers: [AdminAuditService, AdminAuthService, AdminGuard, AdminService],
  exports: [AdminAuditService],
})
export class AdminModule {}
