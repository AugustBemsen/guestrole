import 'reflect-metadata';
import '../src/common/crud.setup';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { INestApplication } from '@nestjs/common';
import { LEGAL_DOCUMENTS } from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createApp } from '../src/app';
import { EMAIL_CONFIG, type EmailConfig } from '../src/modules/emails/email.config';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailService } from '../src/modules/emails/email.service';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { User } from '../src/modules/users/entities/user.entity';
import { uniq } from './fixtures';

// GR-33: legal page versions, the support address, and the support address in every email.
describe('Legal pages and support inbox (GR-33)', () => {
  let app: INestApplication;
  let db: DataSource;
  let support: string;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    support = app.get<EmailConfig>(EMAIL_CONFIG).supportEmail;
  });

  afterAll(() => app.close());

  describe('GET /api/legal', () => {
    it('lists the four policies with versions, draft flag and the support address, without signing in', async () => {
      const res = await request(server()).get('/api/legal').expect(200);
      expect(res.headers['cache-control']).toBe('public, max-age=300');
      expect(res.body).toEqual({
        legalFinal: false,
        supportEmail: support,
        documents: LEGAL_DOCUMENTS.map((d) => ({
          slug: d.slug,
          screen: d.screen,
          title: d.title,
          version: d.version,
          effectiveDate: d.effectiveDate,
          path: `/legal/${d.slug}`,
          draft: true,
        })),
      });
      expect(res.body.documents.map((d: { screen: string }) => d.screen)).toEqual([
        'W05',
        'W06',
        'W07',
        'W08',
      ]);
    });

    it('is read-only and ignores query input', async () => {
      await request(server()).post('/api/legal').send({ legalFinal: true }).expect(404);
      await request(server()).put('/api/legal').send({}).expect(404);
      await request(server()).delete('/api/legal').expect(404);
      const res = await request(server())
        .get('/api/legal')
        .query({ legalFinal: 'true', supportEmail: 'evil@example.com' })
        .expect(200);
      expect(res.body.legalFinal).toBe(false);
      expect(res.body.supportEmail).toBe(support);
    });

    it('answers 404 for an unknown legal path, not a stack trace', async () => {
      const res = await request(server()).get('/api/legal/../../etc/passwd').expect(404);
      expect(JSON.stringify(res.body)).not.toContain('root:');
    });
  });

  describe('accepted versions', () => {
    it('a new creator accepts the Terms and Guidelines versions the API publishes, whatever the client sends', async () => {
      const legal = (await request(server()).get('/api/legal').expect(200)).body as {
        documents: { slug: string; version: string }[];
      };
      const version = (slug: string) => legal.documents.find((d) => d.slug === slug)!.version;
      const email = `${uniq('legal')}@test.local`;
      const base = {
        email,
        password: 'a-long-enough-password',
        displayName: 'Ada',
        acceptTerms: true,
        acceptGuidelines: true,
      };
      // A client can't choose the version it accepts.
      await request(server())
        .post('/api/auth/register')
        .send({ ...base, termsVersionAccepted: '1999-01' })
        .expect(400);
      await request(server()).post('/api/auth/register').send(base).expect(201);
      const user = await db.getRepository(User).findOneByOrFail({ email });
      expect(user.termsVersionAccepted).toBe(version('terms'));
      expect(user.guidelinesVersionAccepted).toBe(version('guidelines'));
    });
  });

  describe('support address in every email', () => {
    it('sets Reply-To to SUPPORT_EMAIL and prints it in the footer', async () => {
      const emails = app.get(EmailService);
      const preview = app.get(EmailProvider) as PreviewEmailProvider;
      const key = `test:${uniq()}:C-E04`;
      await emails.send({
        template: 'C-E04',
        to: 'creator@example.com',
        idempotencyKey: key,
        data: { homeUrl: 'https://guestrole.test/studio' },
      });
      const sent = preview.outbox.find((e) => e.idempotencyKey === key)!;
      expect(sent.replyTo).toBe(support);
      expect(sent.from).not.toContain(support);
      expect(sent.text).toContain(`Questions? Write to ${support}`);
      expect(sent.html).toContain(`mailto:${support}`);
    });
  });
});
