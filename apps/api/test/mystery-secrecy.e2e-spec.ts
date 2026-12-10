import 'reflect-metadata';
import '../src/common/crud.setup';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ProjectStatus } from '@guestrole/shared';
import { RECIPIENT_TEMPLATE_IDS } from '@guestrole/emails';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { ParticipantEvent, recordEvent } from '../src/modules/events/domain-events';
import { Project } from '../src/modules/projects/entities/project.entity';
import { StripeGateway } from '../src/modules/stripe/stripe.gateway';
import { UpdateDeliveryJob } from '../src/modules/updates/update-delivery.job';
import { FakeStripe } from './fake-stripe';
import {
  accessTokenFor,
  makeCreator,
  makeProject,
  makeRole,
  uniq,
  uploadMaterial,
} from './fixtures';
import { sessionObject, signed, stripeEvent, testWebhookSecret } from './stripe-events';

const SECRET = testWebhookSecret();
/** The role's name. It must never reach the gift recipient before release, in any form. */
const SENTINEL = 'SECRET_ROLE_SENTINEL';

// GR-31: the whole gift journey with a role named SECRET_ROLE_SENTINEL. Every page response and every email the
// recipient gets is searched for it (subject, text and HTML, attributes and URLs included).
describe('mystery secrecy (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let outbox: PreviewEmailProvider['outbox'];
  let stripe: FakeStripe;
  let jpeg: Buffer;

  beforeAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    process.env.GIFTS_ENABLED = 'true';
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
    stripe = new FakeStripe();
    stripe.install(app.get(StripeGateway));
    jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#933' } })
      .jpeg()
      .toBuffer();
  });
  afterAll(async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.GIFTS_ENABLED;
    await app.close();
  });

  const server = () => app.getHttpServer();
  const runOutbox = async () => {
    await app.get(EmailOutboxJob).run(500);
    await app.get(EmailOutboxJob).run(500);
  };
  const seen: { what: string; body: unknown }[] = [];
  /** A recipient-facing response: kept for the final sweep, and checked now. */
  function recipientSaw(what: string, body: unknown) {
    seen.push({ what, body });
    expect(JSON.stringify(body), what).not.toContain(SENTINEL);
    return body;
  }

  async function pay(orderId: string) {
    const { payload, header } = signed(
      stripeEvent(
        'checkout.session.completed',
        sessionObject(orderId, { payment_intent: uniq('pi_') }),
      ),
      SECRET,
    );
    await request(server())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', header)
      .send(payload)
      .expect(200);
  }

  it('nothing a gift recipient receives before the video names their role', async () => {
    // A live project with one mystery role and a normal fan on it as the control.
    const creator = await makeCreator(db);
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
      title: `Heist ${uniq()}`,
      releaseEstimateCurrent: '2027-03-01',
    });
    const role = await makeRole(db, project.id, {
      name: SENTINEL,
      typeLabel: `${SENTINEL} type`,
      description: `${SENTINEL} description`,
      promisedAppearance: `${SENTINEL} appearance`,
      recipientDisclosure: 'A few seconds on screen, filmed at home.',
      priceCents: 2500,
      totalSpots: 3,
    });

    // The control fan pays for themselves.
    const fanEmail = `${uniq('fan')}@test.local`;
    const draft = await request(server())
      .post('/api/participants')
      .send({ roleId: role.id, name: 'Fan Control', email: fanEmail })
      .expect(201);
    const fanToken = draft.body.token as string;
    await uploadMaterial(app, fanToken, 'photo_selfie', jpeg);
    await request(server())
      .post('/api/participants/me/consent')
      .set('X-Participant-Token', fanToken)
      .send({ age18Plus: true, likeness: true, aiDisclosure: true, refundPolicy: true })
      .expect(200);
    const fanOrder = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', fanToken)
      .expect(200);
    await pay(fanOrder.body.orderId);

    // The gift: the buyer may see the role; Stripe gets only the buyer's email.
    const buyerEmail = `${uniq('buyer')}@test.local`;
    const giftOrder = await request(server())
      .post('/api/gifts/checkout')
      .send({
        checkoutKey: randomUUID(),
        roleId: role.id,
        buyerName: 'Alex Buyer',
        buyerEmail,
        recipientName: 'Sam',
        message: 'Surprise!',
        acknowledged: true,
      })
      .expect(200);
    const session = [...stripe.sessions.values()].find(
      (s) => s.input.orderId === giftOrder.body.orderId,
    )!;
    expect(session.input.customerEmail).toBe(buyerEmail);
    await pay(giftOrder.body.orderId);
    await runOutbox();
    const g01 = outbox.find((m) => m.to === buyerEmail && m.template === 'G01')!;
    const claimToken = g01.text.match(/\/claim\/([A-Za-z0-9_-]+)/)![1];

    // F08 and the claim.
    const recipient = `${uniq('sam')}@test.local`;
    recipientSaw('F08', (await request(server()).get(`/api/claim/${claimToken}`).expect(200)).body);
    await request(server())
      .post(`/api/claim/${claimToken}/start`)
      .send({ name: 'Sam Recipient', email: recipient })
      .expect(202);
    const code = outbox
      .filter((m) => m.to === recipient && m.template === 'G06')
      .at(-1)!
      .text.match(/Your code: (\d{6})/)![1];
    const claimed = await request(server())
      .post(`/api/claim/${claimToken}/verify`)
      .send({ code })
      .expect(200);
    const castToken = claimed.body.castToken as string;
    recipientSaw('F08 claimed', (await request(server()).get(`/api/claim/${claimToken}`)).body);

    // F04 gift variant.
    recipientSaw(
      'consent',
      (
        await request(server())
          .post(`/api/cast/${castToken}/consent`)
          .send({ age18Plus: true, likeness: true, aiDisclosure: true })
          .expect(200)
      ).body,
    );
    const up = await request(server())
      .post(`/api/cast/${castToken}/materials/upload-url`)
      .send({ slot: 'photo_selfie', mime: 'image/jpeg', sizeBytes: jpeg.length })
      .expect(201);
    recipientSaw('upload-url', up.body);
    await fetch(up.body.upload.url, {
      method: 'PUT',
      headers: up.body.upload.headers,
      body: new Uint8Array(jpeg),
    });
    recipientSaw(
      'confirm',
      (
        await request(server())
          .post(`/api/cast/${castToken}/materials/confirm`)
          .send({ materialId: up.body.materialId })
          .expect(200)
      ).body,
    );
    recipientSaw(
      'submit',
      (await request(server()).post(`/api/cast/${castToken}/submit`).expect(200)).body,
    );
    await runOutbox();
    const recipientId = (
      await db.query(`SELECT id FROM participants WHERE order_id = $1`, [giftOrder.body.orderId])
    )[0].id as string;

    // Replacement request: a reason naming the role is refused, a neutral one goes out (P01).
    const replacements = `/api/projects/${project.id}/materials/cast/${recipientId}/replacements`;
    const named = await request(server())
      .post(replacements)
      .set('Authorization', auth)
      .send({ slots: ['photo_selfie'], reason: `The ${SENTINEL} needs a brighter photo` })
      .expect(422);
    expect(named.body.error).toBe('names_mystery_role');
    const asked = await request(server())
      .post(replacements)
      .set('Authorization', auth)
      .send({ slots: ['photo_selfie'], reason: 'Please send a brighter photo.' })
      .expect(201);
    await runOutbox();
    recipientSaw(
      'replacement view',
      (await request(server()).get(`/api/cast/${castToken}/replacements/${asked.body.id}`)).body,
    );

    // Release estimate: same rule (P07).
    const patch = (body: object) =>
      request(server()).patch(`/api/projects/${project.id}`).set('Authorization', auth).send(body);
    expect(
      (
        await patch({
          releaseEstimate: '2027-05',
          estimateChangeReason: `Reshooting the ${SENTINEL.toLowerCase()} scene`,
        }).expect(422)
      ).body.error,
    ).toBe('names_mystery_role');
    await patch({ releaseEstimate: '2027-05', estimateChangeReason: 'Reshoots.' }).expect(200);
    await runOutbox();

    // A cast update the creator confirmed although it names the role: the fan gets it, the recipient never.
    const sendUpdate = (body: string) =>
      request(server())
        .post(`/api/projects/${project.id}/updates`)
        .set('Authorization', auth)
        .send({
          idempotencyKey: randomUUID(),
          body,
          audience: { type: 'all' },
          mysteryConfirmed: true,
        });
    const leaky = await sendUpdate(`Big day for our ${SENTINEL}!`).expect(201);
    const fine = await sendUpdate('We wrapped the warehouse scene!').expect(201);
    await app.get(UpdateDeliveryJob).runOnce({
      updateIds: [leaky.body.update.id, fine.body.update.id],
    });
    expect(outbox.filter((m) => m.to === fanEmail && /^P0[56]$/.test(m.template))).toHaveLength(2);
    expect(outbox.filter((m) => m.to === recipient && /^P0[56]$/.test(m.template))).toHaveLength(1);
    const alert = outbox.find((m) => m.template === 'A-ALERT' && m.text.includes('mystery_leak'));
    expect(alert).toBeDefined();
    expect(alert!.text).not.toContain(SENTINEL);
    const p05 = outbox.find((m) => m.to === recipient && m.template === 'P05')!;
    const viewToken = p05.text.match(/\/u\/([A-Za-z0-9_-]+)/)?.[1];
    if (viewToken)
      recipientSaw('update viewer', (await request(server()).get(`/api/u/${viewToken}`)).body);

    // Finish casting (P04) and a fresh cast link on request (F04).
    await request(server())
      .post(`/api/projects/${project.id}/finish-casting`)
      .set('Authorization', auth)
      .expect((res) => expect([200, 201]).toContain(res.status));
    await request(server()).post('/api/cast/resend-link').send({ email: recipient }).expect(202);
    await runOutbox();

    // Every page the recipient opens before release.
    const details = recipientSaw(
      'cast details',
      (await request(server()).get(`/api/cast/${castToken}`).expect(200)).body,
    ) as { role: { name: string | null }; updates: { body: string }[] };
    expect(details.role.name).toBeNull();
    expect(details.updates.map((u) => u.body)).toEqual(['We wrapped the warehouse scene!']);
    recipientSaw(
      'cast materials',
      (await request(server()).get(`/api/cast/${castToken}/materials`).expect(200)).body,
    );

    // The malware scan rejects one of the recipient's files (GR-39): F08, as the scan job records it.
    await db.transaction((em) =>
      recordEvent(em, ParticipantEvent.MaterialRejected, 'participant', recipientId, {
        materialId: randomUUID(),
        slot: 'photo_selfie',
      }),
    );
    await runOutbox();

    // Every email the recipient got before release, in full.
    const toRecipient = outbox.filter((m) => m.to === recipient);
    expect(new Set(toRecipient.map((m) => m.template))).toEqual(
      new Set(['G06', 'G07', 'P01', 'P07', 'P05', 'P04', 'F04', 'F08']),
    );
    for (const m of toRecipient) {
      expect(RECIPIENT_TEMPLATE_IDS as readonly string[]).toContain(m.template);
      for (const part of [m.subject, m.text, m.html]) {
        expect(part, `${m.template}`).not.toContain(SENTINEL);
        expect(part.toLowerCase(), `${m.template}`).not.toContain(SENTINEL.toLowerCase());
      }
    }
    // The control fan and the buyer do see the role.
    expect(outbox.find((m) => m.to === fanEmail && m.template === 'F01')!.text).toContain(SENTINEL);
    expect(g01.text).toContain(SENTINEL);

    // After the release the video is out: the page may name the role; P09 still doesn't.
    await db.getRepository(Project).update(project.id, { status: ProjectStatus.InProduction });
    await request(server())
      .post(`/api/projects/${project.id}/release`)
      .set('Authorization', auth)
      .send({ releaseUrl: 'https://www.youtube.com/watch?v=abc', confirmAppearances: true })
      .expect((res) => expect([200, 201]).toContain(res.status));
    await runOutbox();
    const p09 = outbox.find((m) => m.to === recipient && m.template === 'P09')!;
    expect(`${p09.subject}${p09.text}${p09.html}`).not.toContain(SENTINEL);
    const after = await request(server()).get(`/api/cast/${castToken}`).expect(200);
    expect(after.body.role.name).toBe(SENTINEL);
    expect(seen.length).toBeGreaterThan(8);
  });
});
