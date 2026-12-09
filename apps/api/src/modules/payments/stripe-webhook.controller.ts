import { SkipThrottle } from '@nestjs/throttler';
import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Post,
  type RawBodyRequest,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  StripeWebhookService,
  WebhookNotConfiguredError,
  WebhookSignatureError,
} from './stripe-webhook.service';

/**
 * `POST /api/stripe/webhook`. Signature checked on the raw body (rawBody is on
 * in createApp). 400 for a bad signature; any processing error is a 500 so
 * Stripe retries, and the event row rolls back with it.
 */
// Webhooks retry in bursts and health checks poll: no rate limit (GR-34).
@SkipThrottle()
@Controller('stripe')
export class StripeWebhookController {
  constructor(private readonly webhooks: StripeWebhookService) {}

  @Post('webhook')
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined,
  ) {
    let event;
    try {
      event = this.webhooks.verify(req.rawBody, signature);
    } catch (err) {
      if (err instanceof WebhookNotConfiguredError) {
        throw new ServiceUnavailableException({ error: 'stripe_not_configured' });
      }
      if (err instanceof WebhookSignatureError) {
        throw new BadRequestException({ error: 'invalid_signature' });
      }
      throw err;
    }
    const { duplicate, ignored } = await this.webhooks.process(event);
    return { received: true, duplicate, ...(ignored ? { ignored } : {}) };
  }
}
