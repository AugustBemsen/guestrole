import 'reflect-metadata';
import '../src/common/crud.setup';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  GIFT_CLAIM_TTL_DAYS,
  GiftClaimStatus,
  MaterialsStatus,
  PaymentStatus,
  ProjectStatus,
  SpotState,
} from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { hashToken } from '../src/modules/auth/action-tokens.service';
import { CASTING_CONFIG, type CastingConfig } from '../src/modules/casting/casting.config';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { Gift } from '../src/modules/gifts/entities/gift.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StripeGateway } from '../src/modules/stripe/stripe.gateway';
import { FakeStripe } from './fake-stripe';
import { makeCreator, makeProject, makeRole, uniq } from './fixtures';
import { sessionObject, signed, stripeEvent, testWebhookSecret } from './stripe-events';

const SECRET = testWebhookSecret();

// GR-29: mystery gift purchase, G01, F06 gift variant and the buyer's F07 management page.
describe('mystery gift purchase (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let stripe: FakeStripe;
  let outbox: PreviewEmailProvider['outbox'];

  beforeAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    process.env.GIFTS_ENABLED = 'true';
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
  });
  beforeEach(() => {
    stripe = new FakeStripe();
    stripe.install(app.get(StripeGateway));
  });
  afterAll(async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.GIFTS_ENABLED;
    await app.close();
  });

  const server = () => app.getHttpServer();
  const runOutbox = () => app.get(EmailOutboxJob).run(500);

  function deliver(event: object) {
    const { payload, header } = signed(event, SECRET);
    return request(server())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', header)
      .send(payload)
      .expect(200);
  }

  async function openRole(totalSpots = 3) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
      title: `Heist ${uniq()}`,
    });
    const role = await makeRole(db, project.id, {
      name: `Secret Villain ${uniq()}`,
      priceCents: 2500,
      totalSpots,
    });
    return { creator, project, role };
  }

  const giftBody = (role: Role, overrides: Record<string, unknown> = {}) => ({
    checkoutKey: randomUUID(),
    roleId: role.id,
    buyerName: 'Alex Buyer',
    buyerEmail: `${uniq('buyer')}@test.local`,
    recipientName: 'Sam',
    recipientEmail: `${uniq('sam')}@test.local`,
    message: 'Happy birthday!',
    acknowledged: true,
    ...overrides,
  });

  const checkout = (body: object) => request(server()).post('/api/gifts/checkout').send(body);

  /** Buys a gift and lets Stripe confirm it. Returns the links from G01. */
  async function buyGift(role: Role) {
    const body = giftBody(role);
    const res = await checkout(body).expect(200);
    const pi = uniq('pi_');
    stripe.charge(pi, role.priceCents);
    await deliver(
      stripeEvent(
        'checkout.session.completed',
        sessionObject(res.body.orderId, { payment_intent: pi }),
      ),
    );
    await runOutbox();
    const g01 = outbox.filter((m) => m.to === body.buyerEmail && m.template === 'G01');
    expect(g01).toHaveLength(1);
    const claimToken = g01[0].text.match(/\/claim\/([A-Za-z0-9_-]+)/)![1];
    const manageToken = g01[0].text.match(/\/gift\/manage\/([A-Za-z0-9_-]+)/)![1];
    const session = [...stripe.sessions.values()].find(
      (s) => s.input.orderId === res.body.orderId,
    )!;
    const viewToken = new URL(session.input.successUrl).searchParams.get('t')!;
    return {
      body,
      orderId: res.body.orderId as string,
      claimToken,
      manageToken,
      viewToken,
      g01: g01[0],
    };
  }

  it('validates the gift form: acknowledgment, message length, emails', async () => {
    const { role } = await openRole();
    for (const bad of [
      { acknowledged: false },
      { acknowledged: 'yes' },
      { acknowledged: undefined },
      { message: 'x'.repeat(301) },
      { buyerEmail: 'not-an-email' },
      { recipientName: '' },
      { checkoutKey: 'abc' },
    ]) {
      await checkout(giftBody(role, bad)).expect(400);
    }
    // The recipient's email is optional (Q16 default).
    await checkout(giftBody(role, { recipientEmail: '' })).expect(200);
  });

  it('is off without GIFTS_ENABLED', async () => {
    const { role } = await openRole();
    const config = app.get<CastingConfig>(CASTING_CONFIG);
    config.giftsEnabled = false;
    try {
      expect((await checkout(giftBody(role)).expect(404)).body.error).toBe('gifts_disabled');
    } finally {
      config.giftsEnabled = true;
    }
  });

  it('pays once with no materials: spot sold, gift live, empty recipient, G01 not F01', async () => {
    const { role, project } = await openRole();
    const body = giftBody(role);
    const first = await checkout(body).expect(200);
    // A double submit reuses the same checkout and spot.
    const again = await checkout(body).expect(200);
    expect(again.body).toMatchObject({ orderId: first.body.orderId, reused: true });
    expect(
      await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Reserved }),
    ).toBe(1);
    const session = [...stripe.sessions.values()].at(-1)!;
    expect(session.input.productName).toContain('Gift');

    const pi = uniq('pi_');
    stripe.charge(pi, 2500);
    const paidAt = Date.now();
    await deliver(
      stripeEvent(
        'checkout.session.completed',
        sessionObject(first.body.orderId, { payment_intent: pi }),
      ),
    );
    const order = await db.getRepository(Order).findOneByOrFail({ id: first.body.orderId });
    expect(order).toMatchObject({ isGift: true, paymentStatus: PaymentStatus.Paid });
    expect((await db.getRepository(Spot).findOneByOrFail({ id: order.spotId })).state).toBe(
      SpotState.Sold,
    );
    expect((await db.getRepository(Role).findOneByOrFail({ id: role.id })).locked).toBe(true);

    const gift = await db
      .getRepository(Gift)
      .createQueryBuilder('g')
      .addSelect(['g.claimTokenHash', 'g.buyerTokenHash', 'g.recipientEmail', 'g.message'])
      .where('g.orderId = :id', { id: order.id })
      .getOneOrFail();
    expect(gift.claimStatus).toBe(GiftClaimStatus.Unclaimed);
    expect(gift.claimTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(gift.buyerTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(gift.claimTokenHash).not.toBe(gift.buyerTokenHash);
    expect(gift.message).toBe('Happy birthday!');
    const ttl = gift.claimExpiresAt!.getTime() - paidAt;
    expect(Math.abs(ttl - GIFT_CLAIM_TTL_DAYS * 86_400_000)).toBeLessThan(60_000);

    const participant = await db
      .getRepository(Participant)
      .createQueryBuilder('p')
      .addSelect(['p.email', 'p.name'])
      .where('p.orderId = :id', { id: order.id })
      .getOneOrFail();
    expect(participant).toMatchObject({
      email: null,
      name: 'Sam',
      consentId: null,
      materialsStatus: MaterialsStatus.Incomplete,
    });
    expect(order.participantId).toBe(participant.id);

    await runOutbox();
    await runOutbox();
    expect(outbox.filter((m) => m.to === body.buyerEmail && m.template === 'F01')).toHaveLength(0);
    const g01 = outbox.filter((m) => m.to === body.buyerEmail && m.template === 'G01');
    expect(g01).toHaveLength(1);
    expect(g01[0].text).toContain('/claim/');
    expect(g01[0].text).toContain('/gift/manage/');
    // The recipient gets nothing at purchase: the buyer shares the link (Q16 default).
    expect(outbox.filter((m) => m.to === body.recipientEmail)).toHaveLength(0);
    const creatorEmail = (
      await db.query(
        `SELECT u.email FROM users u JOIN creators c ON c.user_id = u.id JOIN projects p ON p.creator_id = c.id WHERE p.id = $1`,
        [project.id],
      )
    )[0].email as string;
    expect(outbox.filter((m) => m.to === creatorEmail && m.template === 'C-E06')).toHaveLength(1);
  });

  it('claim and management tokens are distinct; the claim link reveals no role or project', async () => {
    const { role, project } = await openRole();
    const g = await buyGift(role);
    expect(g.claimToken).not.toBe(g.manageToken);
    const claimLink = g.g01.text.match(/https?:\/\/\S*\/claim\/[A-Za-z0-9_-]+/)![0];
    for (const id of [role.id, project.id, project.shortId, role.name]) {
      expect(claimLink).not.toContain(id);
    }
    // The claim token never opens the management page.
    await request(server()).get(`/api/gifts/manage/${g.claimToken}`).expect(404);
    await request(server())
      .get(`/api/gifts/manage/${uniq('nope')}`)
      .expect(404);
    // Only hashes are stored.
    expect(
      await db
        .getRepository(Gift)
        .createQueryBuilder('g')
        .where('g.buyer_token_hash = :h', { h: g.manageToken })
        .getCount(),
    ).toBe(0);
    expect(
      await db
        .getRepository(Gift)
        .createQueryBuilder('g')
        .where('g.buyer_token_hash = :h', { h: hashToken(g.manageToken) })
        .getCount(),
    ).toBe(1);
  });

  it('F07 shows the buyer what they bought, never the recipient’s email or media', async () => {
    const { role } = await openRole();
    const g = await buyGift(role);
    const res = await request(server()).get(`/api/gifts/manage/${g.manageToken}`).expect(200);
    expect(res.body).toMatchObject({
      role: role.name,
      recipientName: 'Sam',
      message: 'Happy birthday!',
      claimStatus: 'unclaimed',
      materialsReady: false,
      payment: 'paid',
      projectStatus: 'casting_open',
      amountCents: 2500,
      resendAvailableAt: null,
    });
    expect(res.body.claimUrl).toContain(`/claim/${g.claimToken}`);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(g.body.recipientEmail);
    expect(text).not.toContain(g.body.buyerEmail);
    expect(text).not.toMatch(/objectKey|private\/|castUrl|\/cast\//);

    // An unclaimed gift past its window reads as expired, without its link.
    await db
      .getRepository(Gift)
      .update({ orderId: g.orderId }, { claimExpiresAt: new Date(Date.now() - 1000) });
    const expired = await request(server()).get(`/api/gifts/manage/${g.manageToken}`).expect(200);
    expect(expired.body).toMatchObject({ claimStatus: 'expired', claimUrl: null });
  });

  it('F06 shows the claim link to copy; the management link only goes out by email', async () => {
    const { role } = await openRole();
    const g = await buyGift(role);
    const res = await request(server())
      .get(`/api/orders/${g.orderId}/status`)
      .query({ t: g.viewToken })
      .expect(200);
    expect(res.body.status).toBe('paid');
    expect(res.body.gift).toMatchObject({ recipientName: 'Sam' });
    expect(res.body.gift.claimUrl).toContain(`/claim/${g.claimToken}`);
    expect(JSON.stringify(res.body)).not.toContain(g.manageToken);
  });

  it('resends G01 at most once an hour', async () => {
    const { role } = await openRole();
    const g = await buyGift(role);
    const first = await request(server())
      .post(`/api/gifts/manage/${g.manageToken}/resend`)
      .expect(200);
    expect(first.body.sent).toBe(true);
    const second = await request(server())
      .post(`/api/gifts/manage/${g.manageToken}/resend`)
      .expect(200);
    expect(second.body).toMatchObject({
      sent: false,
      resendAvailableAt: first.body.resendAvailableAt,
    });
    await runOutbox();
    await runOutbox();
    expect(outbox.filter((m) => m.to === g.body.buyerEmail && m.template === 'G01')).toHaveLength(
      2,
    );
    const view = await request(server()).get(`/api/gifts/manage/${g.manageToken}`).expect(200);
    expect(view.body.resendAvailableAt).toBe(first.body.resendAvailableAt);
  });

  it('cancel from Stripe frees the spot; the same form key then starts again', async () => {
    const { role } = await openRole(1);
    const body = giftBody(role);
    const first = await checkout(body).expect(200);
    // The only spot is held: a second buyer is sold out.
    expect((await checkout(giftBody(role)).expect(409)).body.error).toBe('sold_out');
    const cancelled = await request(server())
      .post('/api/gifts/checkout/cancel')
      .send({ checkoutKey: body.checkoutKey })
      .expect(200);
    expect(cancelled.body.released).toBe(true);
    expect(
      await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Available }),
    ).toBe(1);
    const again = await checkout(body).expect(200);
    expect(again.body.orderId).not.toBe(first.body.orderId);
    expect(again.body.reused).toBe(false);
    // A pending gift's management link does not work yet.
    const gift = await db.getRepository(Gift).findOneByOrFail({ orderId: again.body.orderId });
    expect(gift.claimExpiresAt).toBeNull();
  });
});
