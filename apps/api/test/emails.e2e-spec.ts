import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { EmailStatus, ProjectStatus } from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { EMAIL_CONFIG, type EmailConfig } from '../src/modules/emails/email.config';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import {
  EmailProvider,
  EmailProviderError,
  type OutgoingEmail,
} from '../src/modules/emails/email.provider';
import { EmailService, recipientHash } from '../src/modules/emails/email.service';
import { EmailEvent } from '../src/modules/emails/entities/email-event.entity';
import { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { signSvix } from '../src/modules/emails/svix';
import { ProjectLifecycleService } from '../src/modules/projects/project-lifecycle.service';
import { User } from '../src/modules/users/entities/user.entity';
import { makeCreator, makeProject, makeRole, uniq } from './fixtures';

/** Fails with the given errors in order, then succeeds. */
class FlakyProvider extends EmailProvider {
  readonly name = 'flaky';
  calls = 0;
  templates: string[] = [];
  constructor(private readonly failures: Error[]) {
    super();
  }
  /** Calls for one template (admin alerts go through the same provider). */
  callsFor(template: string) {
    return this.templates.filter((t) => t === template).length;
  }
  async send(email: OutgoingEmail) {
    this.calls++;
    this.templates.push(email.template);
    const err = this.failures.shift();
    if (err) throw err;
    return { id: `flaky_${uniq()}` };
  }
}

// GR-16: transactional email module.
describe('emails (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let emails: EmailService;
  let preview: PreviewEmailProvider;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    emails = app.get(EmailService);
    preview = app.get(EmailProvider) as PreviewEmailProvider;
  });
  afterAll(() => app.close());

  const withProvider = (provider: EmailProvider) =>
    new EmailService(db.getRepository(EmailEvent), provider, app.get<EmailConfig>(EMAIL_CONFIG));

  it('sends once per idempotency key and stores only a recipient hash', async () => {
    const key = `test:${uniq()}:F02`;
    const before = preview.outbox.length;
    const first = await emails.send({
      template: 'F02',
      to: 'Fan@Example.com',
      idempotencyKey: key,
      data: { project: 'The Midnight Heist' },
    });
    const second = await emails.send({
      template: 'F02',
      to: 'fan@example.com',
      idempotencyKey: key,
      data: { project: 'The Midnight Heist' },
    });
    expect(preview.outbox.length - before).toBe(1);
    expect(second.id).toBe(first.id);
    expect(first).toMatchObject({
      status: EmailStatus.Sent,
      attempts: 1,
      template: 'F02',
      templateVersion: 1,
      recipientHash: recipientHash('fan@example.com'),
    });
    expect(JSON.stringify(first)).not.toContain('example.com');
  });

  it('retries provider 5xx errors and succeeds on the third attempt', async () => {
    const provider = new FlakyProvider([
      new EmailProviderError('503', true),
      new EmailProviderError('502', true),
    ]);
    const event = await withProvider(provider).send({
      template: 'C-E04',
      to: 'creator@example.com',
      idempotencyKey: `test:${uniq()}`,
      data: { homeUrl: 'https://guestrole.test/studio' },
    });
    expect(provider.calls).toBe(3);
    expect(event).toMatchObject({ status: EmailStatus.Sent, attempts: 3, lastError: null });
  });

  it('marks the email failed after 3 attempts, and does not retry 4xx', async () => {
    const down = new FlakyProvider(
      [500, 500, 500, 500].map((s) => new EmailProviderError(`${s}`, true)),
    );
    const failed = await withProvider(down).send({
      template: 'C-E04',
      to: 'creator@example.com',
      idempotencyKey: `test:${uniq()}`,
      data: { homeUrl: 'https://guestrole.test/studio' },
    });
    expect(down.callsFor('C-E04')).toBe(3);
    expect(failed).toMatchObject({ status: EmailStatus.Failed, attempts: 3, lastError: '500' });
    // GR-27: one admin alert per failed email (its own 500 is retried, then it is sent).
    const alert = await db
      .getRepository(EmailEvent)
      .findOneByOrFail({ idempotencyKey: `alert:email_failed:email_event ${failed.id}` });
    expect(alert).toMatchObject({ template: 'A-ALERT', status: EmailStatus.Sent, attempts: 2 });

    const rejected = new FlakyProvider([new EmailProviderError('422 invalid to', false)]);
    const bad = await withProvider(rejected).send({
      template: 'C-E04',
      to: 'creator@example.com',
      idempotencyKey: `test:${uniq()}`,
      data: { homeUrl: 'https://guestrole.test/studio' },
    });
    expect(rejected.callsFor('C-E04')).toBe(1);
    expect(bad.status).toBe(EmailStatus.Failed);
  });

  it('updates delivery status from a signed provider webhook and rejects bad signatures', async () => {
    const sent = await emails.send({
      template: 'X07',
      to: 'fan@example.com',
      idempotencyKey: `test:${uniq()}:X07`,
      data: { amountCents: 2500, currency: 'usd', orderRef: 'GR-1' },
    });
    const secret = app.get<EmailConfig>(EMAIL_CONFIG).webhookSecret!;
    const body = JSON.stringify({
      type: 'email.bounced',
      data: { email_id: sent.providerMessageId },
    });
    const server = app.getHttpServer();

    await request(server)
      .post('/api/emails/webhook')
      .set({ ...signSvix(secret, 'msg_bad', body), 'svix-signature': 'v1,AAAA' })
      .set('Content-Type', 'application/json')
      .send(body)
      .expect(400);

    await request(server)
      .post('/api/emails/webhook')
      .set(signSvix(secret, `msg_${uniq()}`, body))
      .set('Content-Type', 'application/json')
      .send(body)
      .expect(200);
    const after = await db.getRepository(EmailEvent).findOneByOrFail({ id: sent.id });
    expect(after.status).toBe(EmailStatus.Bounced);
  });

  it('emails the creator once when casting goes live (outbox)', async () => {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id);
    await makeRole(db, project.id);
    await app.get(ProjectLifecycleService).publish(project.id);

    const job = app.get(EmailOutboxJob);
    await job.run();
    await job.run();
    const key = `project:${project.id}:C-E06:live`;
    const sent = await db.getRepository(EmailEvent).findBy({ idempotencyKey: key });
    expect(sent).toHaveLength(1);

    const user = await db.getRepository(User).findOneByOrFail({ id: creator.userId });
    const email = preview.outbox.find((e) => e.idempotencyKey === key);
    expect(email).toMatchObject({ to: user.email, subject: `${project.title} is live` });
    expect(email?.text).toContain(`/${creator.slug}`);
    expect(project.status).toBe(ProjectStatus.Draft); // the original object, untouched
  });
});
