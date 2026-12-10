import { Module } from '@nestjs/common';
import { EmailsModule } from '../emails/emails.module';
import { GiftTokensModule } from '../gifts/gift-tokens.module';
import { StorageModule } from '../storage/storage.module';
import { CastingPassService } from './casting-pass.service';
import { OrderStatusController } from './order-status.controller';
import { OrderStatusService } from './order-status.service';
import { PayoutEligibilityJob } from './payout-eligibility.job';
import { RefundsService } from './refunds.service';
import { StripeWebhookController } from './stripe-webhook.controller';
import { StripeWebhookService } from './stripe-webhook.service';

@Module({
  imports: [EmailsModule, GiftTokensModule, StorageModule],
  controllers: [StripeWebhookController, OrderStatusController],
  providers: [
    StripeWebhookService,
    OrderStatusService,
    CastingPassService,
    RefundsService,
    PayoutEligibilityJob,
  ],
  exports: [StripeWebhookService, RefundsService],
})
export class PaymentsModule {}
