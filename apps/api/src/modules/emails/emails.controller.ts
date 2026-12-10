import { SkipThrottle } from '@nestjs/throttler';
import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
  type RawBodyRequest,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EmailStatus } from '@guestrole/shared';
import type { Request } from 'express';
import { EMAIL_CONFIG, type EmailConfig } from './email.config';
import { EmailService } from './email.service';
import { verifySvixSignature } from './svix';

const STATUS_BY_EVENT: Record<string, EmailStatus> = {
  'email.delivered': EmailStatus.Delivered,
  'email.bounced': EmailStatus.Bounced,
  'email.complained': EmailStatus.Complained,
};

// Webhooks retry in bursts and health checks poll: no rate limit (GR-34).
@SkipThrottle()
@Controller('emails')
export class EmailsController {
  constructor(
    private readonly emails: EmailService,
    @Inject(EMAIL_CONFIG) private readonly config: EmailConfig,
  ) {}

  /** Provider delivery webhook (Resend, Svix-signed). Unknown event types are acknowledged and ignored. */
  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('svix-id') id?: string,
    @Headers('svix-timestamp') timestamp?: string,
    @Headers('svix-signature') signature?: string,
  ) {
    if (!this.config.webhookSecret)
      throw new ServiceUnavailableException('Email webhook not configured');
    if (
      !req.rawBody ||
      !verifySvixSignature(this.config.webhookSecret, { id, timestamp, signature }, req.rawBody)
    ) {
      throw new BadRequestException('Invalid signature');
    }
    const event = JSON.parse(req.rawBody.toString()) as {
      type?: string;
      data?: { email_id?: string };
    };
    const status = event.type ? STATUS_BY_EVENT[event.type] : undefined;
    const messageId = event.data?.email_id;
    if (status && messageId) await this.emails.recordDelivery(messageId, status);
    return { received: true };
  }
}
