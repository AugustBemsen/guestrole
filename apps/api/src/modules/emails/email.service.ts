import { redactForLogs } from '../../common/safe-logger';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EmailTemplateData, type EmailTemplateId, renderEmail } from '@guestrole/emails';
import { EmailStatus, POLICY_GATED_EMAILS } from '@guestrole/shared';
import { Repository } from 'typeorm';
import { EMAIL_CONFIG, type EmailConfig } from './email.config';
import { EmailProvider, EmailProviderError } from './email.provider';
import { EmailEvent } from './entities/email-event.entity';
import { namesRole } from '../gifts/secrecy';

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
  /**
   * Creator-written text in an email to a cast member (GR-31): update messages, replacement reasons and labels,
   * estimate reasons. Templates a gift recipient receives take no role name (RECIPIENT_TEMPLATE_IDS), so this is
   * the only way one can leak: when the participant is a mystery gift recipient and the text names their role
   * (whole word, any case), the email is not sent (status suppressed) and a `mystery_leak` alert goes out.
   */
  mysteryCheck?: { participantId: string; creatorText: (string | null | undefined)[] };
}

export type AdminAlertKind = EmailTemplateData['A-ALERT']['kind'];

const GATED = new Set<string>(POLICY_GATED_EMAILS);

/** Error messages can quote values (a DB constraint names the duplicate email): keep addresses out of alerts. */
export function redact(text: string): string {
  return text.replace(/[^\s@()<>"',;:]+@[^\s@()<>"',;:]+\.[a-z]{2,}/gi, '[email]');
}

/** SHA-256 of the lowercased, trimmed address. Logs and tables keep this, never the email. */
export function recipientHash(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

/**
 * The one way to send a transactional email (GR-16). It writes the
 * email_events row first; a duplicate idempotency key returns the existing
 * row without sending. Provider 5xx and network errors are retried with
 * exponential backoff, up to 3 attempts; a final failure raises an admin
 * alert (A-ALERT). Policy-gated templates are recorded as `suppressed` and
 * never sent until EMAIL_POLICY_GATED_ENABLED (GR-27).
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
    const rendered = await renderEmail(input.template, input.data, {
      supportEmail: this.config.supportEmail,
    });
    const leak = input.mysteryCheck ? await this.mysteryLeak(input.mysteryCheck) : false;
    const suppressed = leak || (GATED.has(input.template) && !this.config.policyGatedEnabled);

    const inserted = await this.events
      .createQueryBuilder()
      .insert()
      .into(EmailEvent)
      .values({
        idempotencyKey: input.idempotencyKey,
        template: input.template,
        templateVersion: rendered.version,
        recipientHash: recipientHash(input.to),
        status: suppressed ? EmailStatus.Suppressed : EmailStatus.Queued,
      })
      .orIgnore() // ON CONFLICT DO NOTHING
      .returning('id')
      .execute();
    let id = (inserted.raw as { id: string }[])[0]?.id;
    if (suppressed) {
      if (id && leak) {
        await this.events.update(id, { lastError: 'mystery_leak' });
        await this.alert(
          'mystery_leak',
          `email_event ${id}`,
          `template ${input.template} to a gift recipient named the role; not sent`,
        );
      } else if (id) {
        this.logger.log(`email suppressed (policy-gated) template=${input.template} event=${id}`);
      }
      return this.events.findOneByOrFail({ idempotencyKey: input.idempotencyKey });
    }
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
          replyTo: this.config.supportEmail,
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
    if (input.template === 'A-ALERT') {
      // Never alert about an alert: the log line is the last resort.
      this.logger.error(`ALERT alert_email_failed event=${id}: ${lastError}`);
    } else {
      await this.alert(
        'email_failed',
        `email_event ${id}`,
        `template ${input.template}, ${attempts} attempt(s): ${lastError ?? 'unknown error'}`,
      );
    }
    return this.events.findOneByOrFail({ id });
  }

  /**
   * Admin alert (GR-27): an error log line plus one A-ALERT email per incident (`ref` is the
   * idempotency key part, so a retried failure never alerts twice). `ref` and `detail` carry IDs
   * and technical messages only: never emails, names or tokenised URLs. Never throws.
   */
  async alert(kind: AdminAlertKind, rawRef: string, rawDetail: string): Promise<void> {
    const detail = redactForLogs(redact(rawDetail));
    const ref = redactForLogs(rawRef);
    this.logger.error(`ALERT ${kind} ${ref}: ${detail}`);
    try {
      await this.send({
        template: 'A-ALERT',
        to: this.config.adminAlertEmail,
        idempotencyKey: `alert:${kind}:${ref}`.slice(0, 200),
        data: { kind, ref, detail: detail.slice(0, 500), occurredAt: new Date().toISOString() },
      });
    } catch (err) {
      this.logger.error(`ALERT could not send the ${kind} alert: ${(err as Error).message}`);
    }
  }

  /** True when the participant is a mystery gift recipient and the creator's text names their role. */
  private async mysteryLeak(check: NonNullable<SendEmailInput<never>['mysteryCheck']>) {
    const text = check.creatorText.filter((t): t is string => !!t).join('\n');
    if (!text) return false;
    const [row]: { isGift: boolean; current: string | null; sold: string | null }[] =
      await this.events.manager.query(
        `SELECT o."is_gift" AS "isGift", r."name" AS "current", o."role_snapshot"->>'name' AS "sold"
           FROM "participants" p
           JOIN "orders" o ON o."id" = p."order_id"
           JOIN "roles" r ON r."id" = o."role_id"
          WHERE p."id" = $1`,
        [check.participantId],
      );
    if (!row?.isGift) return false;
    return [row.current, row.sold].some((name) => namesRole(text, name));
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
