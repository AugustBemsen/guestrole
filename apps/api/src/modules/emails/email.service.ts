import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EmailTemplateData, type EmailTemplateId, renderEmail } from '@guestrole/emails';
import { EmailStatus } from '@guestrole/shared';
import { Repository } from 'typeorm';
import { EMAIL_CONFIG, type EmailConfig } from './email.config';
import { EmailProvider, EmailProviderError } from './email.provider';
import { EmailEvent } from './entities/email-event.entity';

export const MAX_EMAIL_ATTEMPTS = 3;

export interface SendEmailInput<K extends EmailTemplateId> {
  template: K;
  to: string;
  data: EmailTemplateData[K];
  /** Unique per logical email, for example `order:{id}:F01`. Retries with it never send twice. */
  idempotencyKey: string;
  /**
   * Send again when the earlier email with this key failed for good (a later job run retrying it, GR-22).
   * Without it a failed key stays failed.
   */
  retryFailed?: boolean;
}

/** SHA-256 of the lowercased, trimmed address. Logs and tables keep this, never the email. */
export function recipientHash(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

/**
 * The one way to send a transactional email (GR-16). It writes the
 * email_events row first; a duplicate idempotency key returns the existing
 * row without sending. Provider 5xx and network errors are retried with
 * exponential backoff, up to 3 attempts; a final failure is logged as an
 * admin alert.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    @InjectRepository(EmailEvent) private readonly events: Repository<EmailEvent>,
    private readonly provider: EmailProvider,
    @Inject(EMAIL_CONFIG) private readonly config: EmailConfig,
  ) {}

  async send<K extends EmailTemplateId>(input: SendEmailInput<K>): Promise<EmailEvent> {
    const rendered = await renderEmail(input.template, input.data);

    const inserted = await this.events
      .createQueryBuilder()
      .insert()
      .into(EmailEvent)
      .values({
        idempotencyKey: input.idempotencyKey,
        template: input.template,
        templateVersion: rendered.version,
        recipientHash: recipientHash(input.to),
        status: EmailStatus.Queued,
      })
      .orIgnore() // ON CONFLICT DO NOTHING
      .returning('id')
      .execute();
    let id = (inserted.raw as { id: string }[])[0]?.id;
    let previousAttempts = 0;
    if (!id) {
      const existing = await this.events.findOneByOrFail({ idempotencyKey: input.idempotencyKey });
      if (!input.retryFailed || existing.status !== EmailStatus.Failed) return existing;
      // Claim the failed row so two retries never both send.
      const claimed = await this.events
        .createQueryBuilder()
        .update(EmailEvent)
        .set({ status: EmailStatus.Queued, templateVersion: rendered.version })
        .where('id = :id AND status = :failed', { id: existing.id, failed: EmailStatus.Failed })
        .returning('id')
        .execute();
      if (!(claimed.raw as { id: string }[])[0]) {
        return this.events.findOneByOrFail({ id: existing.id });
      }
      id = existing.id;
      previousAttempts = existing.attempts;
    }

    let attempts = 0;
    let lastError: string | null = null;
    while (attempts < MAX_EMAIL_ATTEMPTS) {
      attempts++;
      try {
        const { id: providerMessageId } = await this.provider.send({
          from: this.config.from,
          to: input.to,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          idempotencyKey: input.idempotencyKey,
          template: input.template,
        });
        await this.events.update(id, {
          status: EmailStatus.Sent,
          providerMessageId,
          attempts: previousAttempts + attempts,
          lastError: null,
        });
        return this.events.findOneByOrFail({ id });
      } catch (err) {
        lastError = (err as Error).message;
        const retryable = err instanceof EmailProviderError ? err.retryable : false;
        if (!retryable || attempts >= MAX_EMAIL_ATTEMPTS) break;
        await sleep(this.config.retryBaseMs * 2 ** (attempts - 1));
      }
    }

    await this.events.update(id, {
      status: EmailStatus.Failed,
      attempts: previousAttempts + attempts,
      lastError,
    });
    // Admin alert. No Sentry yet: this log line is the alert until it is added.
    this.logger.error(
      `ALERT email_failed event=${id} template=${input.template} key=${input.idempotencyKey} attempts=${attempts}: ${lastError}`,
    );
    return this.events.findOneByOrFail({ id });
  }

  /** Applies a provider delivery event (delivered, bounced, complained). */
  async recordDelivery(providerMessageId: string, status: EmailStatus): Promise<boolean> {
    const result = await this.events.update({ providerMessageId }, { status });
    if (status === EmailStatus.Bounced || status === EmailStatus.Complained) {
      this.logger.warn(`email ${status} provider_message_id=${providerMessageId}`);
    }
    return (result.affected ?? 0) > 0;
  }

  /** Absolute web app URL for a path, for links in emails. */
  webUrl(path: string): string {
    return `${this.config.webUrl}${path.startsWith('/') ? '' : '/'}${path}`;
  }
}
