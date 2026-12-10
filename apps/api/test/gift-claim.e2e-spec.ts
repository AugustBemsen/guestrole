import 'reflect-metadata';
import '../src/common/crud.setup';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  GIFT_CLAIM_CODE_MAX_ATTEMPTS,
  GIFT_CLAIM_CODES_PER_HOUR,
  GiftClaimStatus,
  MaterialsStatus,
  ProjectStatus,
} from '@guestrole/shared';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { Gift } from '../src/modules/gifts/entities/gift.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Project } from '../src/modules/projects/entities/project.entity';
import { Role } from '../src/modules/roles/entities/role.entity';
import { StripeGateway } from '../src/modules/stripe/stripe.gateway';
import { FakeStripe } from './fake-stripe';
import { accessTokenFor, makeCreator, makeProject, makeRole, uniq } from './fixtures';
import { sessionObject, signed, stripeEvent, testWebhookSecret } from './stripe-events';

const SECRET = testWebhookSecret();
/** Every role in this suite is named with it: no recipient-facing response or email may contain it. */
const SENTINEL = 'SECRET_ROLE_SENTINEL';

const RECIPIENT_CONSENT = { age18Plus: true, likeness: true, aiDisclosure: true };

// GR-30: the recipient claims a mystery gift (F08), verifies their email (G06), consents and uploads on their
// private cast link (F04 gift variant), and submits (G07, G02, C-E07).
describe('gift claim (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let outbox: PreviewEmailProvider['outbox'];
  let jpeg: Buffer;

  beforeAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    process.env.GIFTS_ENABLED = 'true';
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
    jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#39c' } })
      .jpeg()
      .toBuffer();
  });
  beforeEach(() => {
    new FakeStripe().install(app.get(StripeGateway));
  });
  afterAll(async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.GIFTS_ENABLED;
    await app.close();
  });

  const server = () => app.getHttpServer();
  const runOutbox = () => app.get(EmailOutboxJob).run(500);
  const mails = (to: string, template: string) =>
    outbox.filter((m) => m.to === to && m.template === template);
  const noSentinel = (value: unknown) => expect(JSON.stringify(value)).not.toContain(SENTINEL);

  /** A paid gift in an open project, as GR-29 leaves it. */
  async function paidGift(opts: { disclosure?: string | null } = {}) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
      title: `Heist ${uniq()}`,
    });
    const role = await makeRole(db, project.id, {
      name: `${SENTINEL} ${uniq()}`,
      typeLabel: `${SENTINEL} type`,
      description: `${SENTINEL} description`,
      promisedAppearance: `${SENTINEL} appearance`,
      recipientDisclosure: opts.disclosure ?? null,
      priceCents: 2500,
      totalSpots: 3,
    });
    const buyerEmail = `${uniq('buyer')}@test.local`;
    const res = await request(server())
      .post('/api/gifts/checkout')
      .send({
        checkoutKey: randomUUID(),
        roleId: role.id,
        buyerName: 'Alex Buyer',
        buyerEmail,
        recipientName: 'Sam',
        message: 'Happy birthday!',
        acknowledged: true,
      })
      .expect(200);
    const { payload, header } = signed(
      stripeEvent(
        'checkout.session.completed',
        sessionObject(res.body.orderId, { payment_intent: uniq('pi_') }),
      ),
      SECRET,
    );
    await request(server())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', header)
      .send(payload)
      .expect(200);
    await runOutbox();
    const g01 = mails(buyerEmail, 'G01')[0];
    const claimToken = g01.text.match(/\/claim\/([A-Za-z0-9_-]+)/)![1];
    const manageToken = g01.text.match(/\/gift\/manage\/([A-Za-z0-9_-]+)/)![1];
    const gift = await db.getRepository(Gift).findOneByOrFail({ orderId: res.body.orderId });
    return {
      creator,
      project,
      role,
      buyerEmail,
      orderId: res.body.orderId as string,
      claimToken,
      manageToken,
      gift,
    };
  }

  const start = (claimToken: string, email: string, name = 'Sam Recipient') =>
    request(server()).post(`/api/claim/${claimToken}/start`).send({ name, email });
  const verify = (claimToken: string, body: object) =>
    request(server()).post(`/api/claim/${claimToken}/verify`).send(body);

  /** The code from the latest G06 to this address. */
  function codeFor(email: string) {
    const all = mails(email, 'G06');
    return all[all.length - 1].text.match(/Your code: (\d{6})/)![1];
  }

  async function claim(g: Awaited<ReturnType<typeof paidGift>>) {
    const email = `${uniq('sam')}@test.local`;
    await start(g.claimToken, email).expect(202);
    const res = await verify(g.claimToken, { code: codeFor(email) }).expect(200);
    return { email, castToken: res.body.castToken as string };
  }

  async function upload(castToken: string, slot: string) {
    const res = await request(server())
      .post(`/api/cast/${castToken}/materials/upload-url`)
      .send({ slot, mime: 'image/jpeg', sizeBytes: jpeg.length })
      .expect(201);
    const put = await fetch(res.body.upload.url, {
      method: 'PUT',
      headers: res.body.upload.headers,
      body: new Uint8Array(jpeg),
    });
    expect(put.status).toBe(200);
    await request(server())
      .post(`/api/cast/${castToken}/materials/confirm`)
      .send({ materialId: res.body.materialId })
      .expect(200);
  }

  it('F08 shows the mystery card and never the role; other links do not open it', async () => {
    const g = await paidGift({ disclosure: 'A short speaking moment, filmed indoors.' });
    const res = await request(server()).get(`/api/claim/${g.claimToken}`).expect(200);
    expect(res.body).toMatchObject({
      state: 'valid',
      recipientName: 'Sam',
      from: 'Alex Buyer',
      message: 'Happy birthday!',
      card: {
        project: { title: g.project.title },
        creator: { displayName: expect.any(String) },
        role: { disclosure: 'A short speaking moment, filmed indoors.' },
        consentRequirements: { refundPolicy: false },
      },
    });
    expect(
      res.body.card.role.slots.find((s: { slot: string }) => s.slot === 'photo_selfie'),
    ).toMatchObject({ required: true });
    noSentinel(res.body);
    expect(JSON.stringify(res.body)).not.toContain(g.role.id);
    expect(JSON.stringify(res.body)).not.toContain(g.buyerEmail);
    expect(g.claimToken).not.toContain(g.role.id.slice(0, 8));

    await request(server()).get(`/api/claim/${g.manageToken}`).expect(404);
    const bad = await request(server()).get('/api/claim/not-a-token').expect(404);
    expect(bad.body.error).toBe('link_invalid');
  });

  it('claims once with the emailed code: participant verified, G02 to the buyer', async () => {
    const g = await paidGift();
    const email = `${uniq('sam')}@test.local`;
    const started = await start(g.claimToken, email).expect(202);
    expect(started.body.sent).toBe(true);
    const g06 = mails(email, 'G06');
    expect(g06).toHaveLength(1);
    noSentinel({ subject: g06[0].subject, html: g06[0].html, text: g06[0].text });

    const res = await verify(g.claimToken, { code: codeFor(email) }).expect(200);
    expect(res.body.castPath).toBe(`/cast/${res.body.castToken}`);

    const gift = await db.getRepository(Gift).findOneByOrFail({ id: g.gift.id });
    expect(gift.claimStatus).toBe(GiftClaimStatus.Claimed);
    expect(gift.claimedAt).not.toBeNull();
    const participant = await db
      .getRepository(Participant)
      .createQueryBuilder('p')
      .addSelect(['p.email', 'p.name'])
      .where('p.order_id = :orderId', { orderId: g.orderId })
      .getOneOrFail();
    expect(participant).toMatchObject({ email, name: 'Sam Recipient' });
    expect(participant.emailVerifiedAt).not.toBeNull();

    // Single use: the same code, a new start or a second device all fail now.
    expect((await verify(g.claimToken, { code: codeFor(email) }).expect(409)).body.error).toBe(
      'already_claimed',
    );
    expect((await start(g.claimToken, 'other@test.local').expect(409)).body.error).toBe(
      'already_claimed',
    );
    const view = await request(server()).get(`/api/claim/${g.claimToken}`).expect(200);
    expect(view.body).toMatchObject({ state: 'claimed', card: null });
    expect(view.body.supportEmail).toBeTruthy();

    await runOutbox();
    const g02 = mails(g.buyerEmail, 'G02');
    expect(g02).toHaveLength(1);
    expect(g02[0].text).toContain(`/gift/manage/${g.manageToken}`);
    // F07 reflects the claim.
    const manage = await request(server()).get(`/api/gifts/manage/${g.manageToken}`).expect(200);
    expect(manage.body.claimStatus).toBe('claimed');
    expect(manage.body.claimUrl).toBeNull();
  });

  it('two devices verifying at once: exactly one claims', async () => {
    const g = await paidGift();
    const email = `${uniq('sam')}@test.local`;
    await start(g.claimToken, email).expect(202);
    const code = codeFor(email);
    const results = await Promise.all([
      verify(g.claimToken, { code }),
      verify(g.claimToken, { code }),
      verify(g.claimToken, { code }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) {
      expect(r.body.error).toBe('already_claimed');
    }
    await runOutbox();
    expect(mails(g.buyerEmail, 'G02')).toHaveLength(1);
  });

  it('locks a code after 5 wrong tries; new codes replace old ones and are capped per hour', async () => {
    const g = await paidGift();
    const email = `${uniq('sam')}@test.local`;
    await start(g.claimToken, email).expect(202);
    const right = codeFor(email);
    const wrong = right === '000000' ? '111111' : '000000';
    for (let i = 1; i < GIFT_CLAIM_CODE_MAX_ATTEMPTS; i++) {
      const res = await verify(g.claimToken, { code: wrong }).expect(422);
      expect(res.body).toMatchObject({
        error: 'code_invalid',
        attemptsLeft: GIFT_CLAIM_CODE_MAX_ATTEMPTS - i,
      });
    }
    expect((await verify(g.claimToken, { code: wrong }).expect(410)).body.error).toBe(
      'code_locked',
    );
    // Locked means locked: even the right code fails now.
    expect((await verify(g.claimToken, { code: right }).expect(410)).body.error).toBe(
      'code_expired',
    );

    // A new code works; the one before it no longer does.
    await start(g.claimToken, email).expect(202);
    const second = codeFor(email);
    await start(g.claimToken, email).expect(202);
    const third = codeFor(email);
    if (second !== third) {
      expect((await verify(g.claimToken, { code: second }).expect(422)).body.error).toBe(
        'code_invalid',
      );
    }
    for (let i = 3; i < GIFT_CLAIM_CODES_PER_HOUR; i++)
      await start(g.claimToken, email).expect(202);
    expect((await start(g.claimToken, email).expect(429)).body.error).toBe('too_many_codes');
    await verify(g.claimToken, { code: codeFor(email) }).expect(200);
    await verify(g.claimToken, {}).expect(400);
  });

  it('the G06 button claims too, but only with the latest link', async () => {
    const g = await paidGift();
    const email = `${uniq('sam')}@test.local`;
    await start(g.claimToken, email).expect(202);
    const first = mails(email, 'G06')[0].text.match(/\?v=([A-Za-z0-9_-]+)/)![1];
    await start(g.claimToken, email).expect(202);
    const latest = mails(email, 'G06')[1].text.match(/\?v=([A-Za-z0-9_-]+)/)![1];
    expect((await verify(g.claimToken, { linkToken: first }).expect(410)).body.error).toBe(
      'code_expired',
    );
    await verify(g.claimToken, { linkToken: latest }).expect(200);
  });

  it('F08 states: expired, revoked, cancelled', async () => {
    const expired = await paidGift();
    await db
      .getRepository(Gift)
      .update(expired.gift.id, { claimExpiresAt: new Date(Date.now() - 1000) });
    expect(
      (await request(server()).get(`/api/claim/${expired.claimToken}`).expect(200)).body,
    ).toMatchObject({ state: 'expired', card: null });
    expect((await start(expired.claimToken, 'x@test.local').expect(409)).body.error).toBe(
      'claim_expired',
    );

    const revoked = await paidGift();
    await db.getRepository(Gift).update(revoked.gift.id, { claimStatus: GiftClaimStatus.Revoked });
    expect(
      (await request(server()).get(`/api/claim/${revoked.claimToken}`).expect(200)).body.state,
    ).toBe('revoked');

    const cancelled = await paidGift();
    await db
      .getRepository(Project)
      .update(cancelled.project.id, { status: ProjectStatus.Cancelled, cancelledAt: new Date() });
    expect(
      (await request(server()).get(`/api/claim/${cancelled.claimToken}`).expect(200)).body.state,
    ).toBe('cancelled');
    expect((await start(cancelled.claimToken, 'x@test.local').expect(409)).body.error).toBe(
      'gift_cancelled',
    );
  });

  it('F04 gift variant: consent without refund policy, upload, submit; G07 and C-E07 once', async () => {
    const g = await paidGift({ disclosure: 'You will be on screen for a few seconds.' });
    const { email, castToken } = await claim(g);
    const auth = `Bearer ${await accessTokenFor(app, g.creator)}`;
    const creatorEmail = (
      await db.query(
        `SELECT u.email FROM users u JOIN creators c ON c.user_id = u.id WHERE c.id = $1`,
        [g.creator.id],
      )
    )[0].email as string;

    const details = await request(server()).get(`/api/cast/${castToken}`).expect(200);
    expect(details.body.role).toEqual({
      id: null,
      name: null,
      typeLabel: null,
      promisedAppearance: null,
    });
    expect(details.body.gift).toMatchObject({
      submitted: false,
      from: 'Alex Buyer',
      message: 'Happy birthday!',
      disclosure: 'You will be on screen for a few seconds.',
    });
    noSentinel(details.body);
    expect(JSON.stringify(details.body)).not.toContain(g.role.id);
    noSentinel((await request(server()).get(`/api/cast/${castToken}/materials`).expect(200)).body);

    // Nothing is complete yet.
    const early = await request(server()).post(`/api/cast/${castToken}/submit`).expect(422);
    expect(early.body.error).toBe('draft_incomplete');

    const consent = await request(server())
      .post(`/api/cast/${castToken}/consent`)
      .send(RECIPIENT_CONSENT)
      .expect(200);
    expect(consent.body.consentRequirements.refundPolicy).toBe(false);
    noSentinel(consent.body);
    await upload(castToken, 'photo_selfie');
    await runOutbox();
    // Before submit the creator neither sees the recipient nor gets C-E07.
    expect(mails(creatorEmail, 'C-E07')).toHaveLength(0);
    const before = await request(server())
      .get(`/api/projects/${g.project.id}/materials`)
      .set('Authorization', auth)
      .expect(200);
    expect(before.body.counts.members).toBe(0);

    const submitted = await request(server()).post(`/api/cast/${castToken}/submit`).expect(200);
    expect(submitted.body.gift.submitted).toBe(true);
    noSentinel(submitted.body);
    await request(server()).post(`/api/cast/${castToken}/submit`).expect(200);
    await runOutbox();

    const g07 = mails(email, 'G07');
    expect(g07).toHaveLength(1);
    noSentinel({ subject: g07[0].subject, html: g07[0].html, text: g07[0].text });
    expect(g07[0].text).toMatch(/\/cast\/[A-Za-z0-9_-]+/);
    const ce07 = mails(creatorEmail, 'C-E07');
    expect(ce07).toHaveLength(1);
    expect(ce07[0].text).toContain('photo_selfie');

    const after = await request(server())
      .get(`/api/projects/${g.project.id}/materials`)
      .set('Authorization', auth)
      .expect(200);
    expect(after.body.counts.members).toBe(1);
    const participant = await db.getRepository(Participant).findOneByOrFail({ orderId: g.orderId });
    expect(participant.materialsStatus).toBe(MaterialsStatus.Submitted);

    const late = await request(server())
      .post(`/api/cast/${castToken}/consent`)
      .send(RECIPIENT_CONSENT)
      .expect(409);
    expect(late.body.error).toBe('already_submitted');
    // A replacement request later keeps the recipient in the creator's cast and out of onboarding.
    await request(server())
      .post(`/api/projects/${g.project.id}/materials/cast/${participant.id}/replacements`)
      .set('Authorization', auth)
      .send({ slots: ['photo_selfie'], reason: 'Please send a brighter photo.' })
      .expect(201);
    const during = await request(server())
      .get(`/api/projects/${g.project.id}/materials`)
      .set('Authorization', auth)
      .expect(200);
    expect(during.body.counts.members).toBe(1);
    expect(
      (await request(server()).get(`/api/cast/${castToken}`).expect(200)).body.gift.submitted,
    ).toBe(true);
    expect(
      (
        await request(server())
          .post(`/api/cast/${castToken}/consent`)
          .send(RECIPIENT_CONSENT)
          .expect(409)
      ).body.error,
    ).toBe('already_submitted');
    await runOutbox();
    // G02 went to the buyer at claim time; the recipient got only G06, G07 and the P01 above.
    expect(
      outbox
        .filter((m) => m.to === email)
        .map((m) => m.template)
        .sort(),
    ).toEqual(['G06', 'G07', 'P01']);
  });

  it('a fan who paid for themselves cannot use the gift steps', async () => {
    const g = await paidGift();
    const { castToken } = await claim(g);
    // Make the order look personal: the gift endpoints refuse it.
    await db.query(`UPDATE orders SET is_gift = false WHERE id = $1`, [g.orderId]);
    expect(
      (await request(server()).post(`/api/cast/${castToken}/submit`).expect(409)).body.error,
    ).toBe('not_a_gift');
    await db.query(`UPDATE orders SET is_gift = true WHERE id = $1`, [g.orderId]);
  });

  it('the creator writes the recipient disclosure on the role', async () => {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, { status: ProjectStatus.Draft });
    const role = await makeRole(db, project.id, { name: 'Lead' });
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const res = await request(server())
      .patch(`/api/roles/${role.id}`)
      .set('Authorization', auth)
      .send({ recipientDisclosure: '  A short cameo.  ' })
      .expect(200);
    expect(res.body.recipientDisclosure).toBe('A short cameo.');
    await request(server())
      .patch(`/api/roles/${role.id}`)
      .set('Authorization', auth)
      .send({ recipientDisclosure: 'x'.repeat(501) })
      .expect(400);
    const cleared = await request(server())
      .patch(`/api/roles/${role.id}`)
      .set('Authorization', auth)
      .send({ recipientDisclosure: '' })
      .expect(200);
    expect(cleared.body.recipientDisclosure).toBeNull();
    expect(
      (await db.getRepository(Role).findOneByOrFail({ id: role.id })).recipientDisclosure,
    ).toBe(null);
  });
});
