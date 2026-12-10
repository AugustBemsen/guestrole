import { Module } from '@nestjs/common';
import { OrderStatusController } from './order-status.controller';
import { OrderStatusService } from './order-status.service';
import { StripeWebhookController } from './stripe-webhook.controller';
import { StripeWebhookService } from './stripe-webhook.service';

@Module({
  controllers: [StripeWebhookController, OrderStatusController],
  providers: [StripeWebhookService, OrderStatusService],
  exports: [StripeWebhookService],
})
export class PaymentsModule {}
