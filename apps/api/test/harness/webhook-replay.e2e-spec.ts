import 'reflect-metadata';
import '../../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { ActionTokenPurpose, PaymentStatus, ProjectStatus, SpotState } from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { ActionTokensService } from '../../src/modules/auth/action-tokens.service';
import { CheckoutService } from '../../src/modules/checkout/checkout.service';
import { ReservationSweeperJob } from '../../src/modules/checkout/reservation-sweeper.job';
import { EmailOutboxJob } from '../../src/modules/emails/email-outbox.job';
import { EmailEvent } from '../../src/modules/emails/entities/email-event.entity';
import { Order } from '../../src/modules/orders/entities/order.entity';
import { Participant } from '../../src/modules/orders/entities/participant.entity';
import type { Role } from '../../src/modules/roles/entities/role.entity';
import { Spot } from '../../src/modules/roles/entities/spot.entity';
import { StripeGateway } from '../../src/modules/stripe/stripe.gateway';
import { FakeStripe } from '../fake-stripe';
import { makeCompleteParticipant, makeCreator, makeProject, makeRole } from '../fixtures';
import { sessionObject, signed, stripeEvent, testWebhookSecret } from '../stripe-events';

const SECRET = testWebhookSecret();

// GR-17: replayed and out-of-order Stripe events never duplicate orders or emails.
describe('webhook replay (harness)', () => {
  let app: INestApplication;
  let db: DataSource;

  beforeAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
  });
  beforeEach(() => new FakeStripe().install(app.get(StripeGateway)));
  afterAll(async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    await app.close();
  });

  const server = () => app.getHttpServer();

  function deliver(event: object) {
    const { payload, header } = signed(event, SECRET);
    return request(server())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', header)
      .send(payload);
  }

  async function openRole(totalSpots = 1) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
    });
    return makeRole(db, project.id, { totalSpots });
  }

  async function checkout(role: Role): Promise<string> {
    const p = await makeCompleteParticipant(db, role);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, p.id, 3600);
    const res = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .expect(200);
    return res.body.orderId as string;
  }

  const emailsFor = (orderId: string) =>
    db
      .getRepository(EmailEvent)
      .createQueryBuilder('e')
      .where('e.idempotencyKey LIKE :prefix', { prefix: `order:${orderId}:%` })
      .getMany();

  it('the same signed completed event 5 times concurrently: 1 paid order, 1 email per template', async () => {
    const role = await openRole();
    const orderId = await checkout(role);
    const event = stripeEvent('checkout.session.completed', sessionObject(orderId));

    const results = await Promise.all(Array.from({ length: 5 }, () => deliver(event)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => r.body.duplicate === false)).toHaveLength(1);

    const outbox = app.get(EmailOutboxJob);
    await Promise.all([outbox.run(500), outbox.run(500), outbox.run(500)]);

    expect(
      await db.getRepository(Order).countBy({ roleId: role.id, paymentStatus: PaymentStatus.Paid }),
    ).toBe(1);
    expect(await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Sold })).toBe(
      1,
    );
    const emails = await emailsFor(orderId);
    expect(emails.map((e) => e.template).sort()).toEqual(['C-E06', 'F01']);
  });

  it('one fan paid twice (two tabs), both webhooks at once, 5 rounds: 1 cast order, 1 refund, no deadlock', async () => {
    for (let round = 0; round < 5; round++) {
      const role = await openRole(2);
      const p = await makeCompleteParticipant(db, role);
      const { token } = await app
        .get(ActionTokensService)
        .issue(ActionTokenPurpose.ParticipantDraft, p.id, 3600);
      const pay = () =>
        request(server()).post('/api/checkout').set('X-Participant-Token', token).expect(200);
      const first = (await pay()).body.orderId as string;
      // Released without Stripe noticing, so the fan can start a second checkout.
      await app.get(CheckoutService).release(first);
      const second = (await pay()).body.orderId as string;

      const results = await Promise.all(
        [first, second].map((id) =>
          deliver(stripeEvent('checkout.session.completed', sessionObject(id))),
        ),
      );
      expect(results.map((r) => r.status)).toEqual([200, 200]);

      const orders = await db.getRepository(Order).findBy({ roleId: role.id });
      const kept = orders.filter((o) => o.paymentStatus === PaymentStatus.Paid && !o.needsRefund);
      const refunded = orders.filter((o) => o.needsRefund);
      expect(kept).toHaveLength(1);
      expect(refunded).toHaveLength(1);
      expect(await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Sold })).toBe(
        1,
      );
      const linked = await db.getRepository(Participant).findOneByOrFail({ id: p.id });
      expect(linked.orderId).toBe(kept[0].id);
    }
  });

  it('expired then completed, spot still free: paid', async () => {
    const role = await openRole();
    const orderId = await checkout(role);
    const session = sessionObject(orderId);
    await deliver(
      stripeEvent('checkout.session.expired', { ...session, status: 'expired' }),
    ).expect(200);
    await deliver(stripeEvent('checkout.session.completed', session)).expect(200);
    const order = await db.getRepository(Order).findOneByOrFail({ id: orderId });
    expect(order).toMatchObject({ paymentStatus: PaymentStatus.Paid, needsRefund: false });
    expect(await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Sold })).toBe(
      1,
    );
  });

  it('expired then completed, spot re-sold meanwhile: paid with needs_refund, no oversell', async () => {
    const role = await openRole();
    const first = await checkout(role);
    const session = sessionObject(first);
    await deliver(
      stripeEvent('checkout.session.expired', { ...session, status: 'expired' }),
    ).expect(200);
    const second = await checkout(role);
    await deliver(stripeEvent('checkout.session.completed', sessionObject(second))).expect(200);
    await deliver(stripeEvent('checkout.session.completed', session)).expect(200);

    expect(await db.getRepository(Order).findOneByOrFail({ id: first })).toMatchObject({
      paymentStatus: PaymentStatus.Paid,
      needsRefund: true,
    });
    expect(await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Sold })).toBe(
      1,
    );
  });

  it('replays a whole day of events in random order without changing the outcome', async () => {
    const role = await openRole(3);
    const orders = [await checkout(role), await checkout(role), await checkout(role)];
    // Order 0 pays, order 1 expires, order 2 pays; every event is delivered twice, shuffled.
    const events = [
      stripeEvent('checkout.session.completed', sessionObject(orders[0])),
      stripeEvent('checkout.session.expired', sessionObject(orders[1])),
      stripeEvent('checkout.session.completed', sessionObject(orders[2])),
    ];
    const deliveries = [...events, ...events].sort(() => Math.random() - 0.5);
    for (const e of deliveries) await deliver(e).expect(200);
    await app.get(ReservationSweeperJob).run(new Date(Date.now() + 3600_000));

    const statuses = await Promise.all(
      orders.map(
        async (id) => (await db.getRepository(Order).findOneByOrFail({ id })).paymentStatus,
      ),
    );
    expect(statuses).toEqual([PaymentStatus.Paid, PaymentStatus.Expired, PaymentStatus.Paid]);
    expect(await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Sold })).toBe(
      2,
    );
    expect(
      await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Available }),
    ).toBe(1);
  });
});
