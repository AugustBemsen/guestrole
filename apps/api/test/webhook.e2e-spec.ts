import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  ActionTokenPurpose,
  MaterialAccessState,
  PaymentStatus,
  ProjectStatus,
  SpotState,
  RefundReason,
  RefundStatus,
} from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { ActionTokensService } from '../src/modules/auth/action-tokens.service';
import { CheckoutService } from '../src/modules/checkout/checkout.service';
import { ReservationSweeperJob } from '../src/modules/checkout/reservation-sweeper.job';
import { Creator } from '../src/modules/creators/creator.entity';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { Material } from '../src/modules/materials/entities/material.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Refund } from '../src/modules/payments/entities/refund.entity';
import { StripeEvent } from '../src/modules/payments/entities/stripe-event.entity';
import { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StripeGateway } from '../src/modules/stripe/stripe.gateway';
import { FakeStripe } from './fake-stripe';
import { makeCompleteParticipant, makeCreator, makeProject, makeRole, uniq } from './fixtures';
import { sessionObject, signed, stripeEvent, testWebhookSecret } from './stripe-events';

const SECRET = testWebhookSecret();

// GR-15: Stripe webhook, paid cast record and F06 order status.
describe('Stripe webhook (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let stripe: FakeStripe;
  let outbox: PreviewEmailProvider['outbox'];

  beforeAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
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
    await app.close();
  });

  const server = () => app.getHttpServer();

  function deliver(event: object, secret = SECRET) {
    const { payload, header } = signed(event, secret);
    return request(server())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', header)
      .send(payload);
  }

  /** A fan with a pending order on a 1-spot (by default) role, as after F05 Pay. */
  async function pendingOrder(totalSpots = 1) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
    });
    const role = await makeRole(db, project.id, { priceCents: 2500, totalSpots });
    const participant = await makeCompleteParticipant(db, role);
    const tokens = app.get(ActionTokensService);
    const { token } = await tokens.issue(ActionTokenPurpose.ParticipantDraft, participant.id, 3600);
    const res = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .expect(200);
    const order = await db.getRepository(Order).findOneByOrFail({ id: res.body.orderId });
    const session = [...stripe.sessions.values()].at(-1)!;
    const viewToken = new URL(session.input.successUrl).searchParams.get('t')!;
    return {
      creator,
      project,
      role,
      participant,
      order,
      viewToken,
      token,
      email: participant.email!,
    };
  }

  const reload = (id: string) => db.getRepository(Order).findOneByOrFail({ id });
  const orderWithSession = (id: string) =>
    db
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect('o.stripeCheckoutSessionId')
      .where('o.id = :id', { id })
      .getOneOrFail();
  const emailsTo = (to: string, template: string) =>
    outbox.filter((e) => e.to === to && e.template === template);
  const sendOutbox = () => app.get(EmailOutboxJob).run(500);

  it('rejects a bad or missing signature with 400', async () => {
    const event = stripeEvent('checkout.session.completed', sessionObject(uniq()));
    expect((await deliver(event, testWebhookSecret())).status).toBe(400);
    await request(server())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(event))
      .expect(400);
    expect(await db.getRepository(StripeEvent).countBy({ id: event.id })).toBe(0);
  });

  it('turns a paid session into one paid cast record, once, even delivered 3 times', async () => {
    const { order, role, participant, email, viewToken, creator } = await pendingOrder();
    const pi1 = uniq('pi_');
    const event = stripeEvent(
      'checkout.session.completed',
      sessionObject(order.id, { payment_intent: pi1 }),
    );

    const results = await Promise.all([deliver(event), deliver(event), deliver(event)]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(results.filter((r) => r.body.duplicate === false)).toHaveLength(1);

    const paid = await db
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect(['o.stripePaymentIntentId', 'o.stripeChargeId'])
      .where('o.id = :id', { id: order.id })
      .getOneOrFail();
    expect(paid).toMatchObject({
      paymentStatus: PaymentStatus.Paid,
      payoutStatus: 'pending',
      needsRefund: false,
      stripePaymentIntentId: pi1,
      stripeChargeId: `ch_for_${pi1}`,
      grossCents: 2500,
      commissionCents: 250,
      stripeFeeCents: 88,
      netCents: 2500 - 250 - 88,
    });
    expect((await db.getRepository(Spot).findOneByOrFail({ id: order.spotId })).state).toBe(
      SpotState.Sold,
    );
    expect((await db.getRepository(Role).findOneByOrFail({ id: role.id })).locked).toBe(true);
    const materials = await db.getRepository(Material).findBy({ participantId: participant.id });
    expect(materials.every((m) => m.accessState === MaterialAccessState.Available)).toBe(true);

    await sendOutbox();
    await sendOutbox();
    expect(emailsTo(email, 'F01')).toHaveLength(1);
    expect(emailsTo(email, 'F01')[0].text).toContain(`/order/${order.id}/status?t=`);
    const creatorUser = await db
      .getRepository(Creator)
      .createQueryBuilder('c')
      .addSelect('c.userId')
      .where('c.id = :id', { id: creator.id })
      .getOneOrFail();
    const creatorEmail = (
      await db.query(`SELECT email FROM users WHERE id = $1`, [creatorUser.userId])
    )[0].email;
    expect(emailsTo(creatorEmail, 'C-E06')).toHaveLength(1);

    // F06 shows success with the view token, and nothing without it.
    const status = await request(server())
      .get(`/api/orders/${order.id}/status`)
      .query({ t: viewToken })
      .expect(200);
    expect(status.body).toMatchObject({ status: 'paid', role: role.name, amountCents: 2500 });
    await request(server()).get(`/api/orders/${order.id}/status`).expect(404);
    await request(server()).get(`/api/orders/${order.id}/status`).query({ t: 'wrong' }).expect(404);
  });

  it('shows pending on F06 before the webhook arrives', async () => {
    const { order, viewToken } = await pendingOrder();
    const res = await request(server())
      .get(`/api/orders/${order.id}/status`)
      .set('X-Order-Token', viewToken)
      .expect(200);
    expect(res.body.status).toBe('pending');
  });

  it('releases the spot on checkout.session.expired and sends F03 once', async () => {
    const { order, email, viewToken } = await pendingOrder();
    const event = stripeEvent(
      'checkout.session.expired',
      sessionObject(order.id, { status: 'expired', payment_status: 'unpaid' }),
    );
    await deliver(event).expect(200);
    await deliver(event).expect(200);
    expect((await reload(order.id)).paymentStatus).toBe(PaymentStatus.Expired);
    expect((await db.getRepository(Spot).findOneByOrFail({ id: order.spotId })).state).toBe(
      SpotState.Available,
    );
    await sendOutbox();
    expect(emailsTo(email, 'F03')).toHaveLength(1);
    const res = await request(server())
      .get(`/api/orders/${order.id}/status`)
      .query({ t: viewToken });
    expect(res.body.status).toBe('failed');
  });

  it('handles events out of order: expired, then a paid session still gets the free spot', async () => {
    const { order } = await pendingOrder();
    await deliver(stripeEvent('checkout.session.expired', sessionObject(order.id))).expect(200);
    await deliver(stripeEvent('checkout.session.completed', sessionObject(order.id))).expect(200);
    const paid = await reload(order.id);
    expect(paid.paymentStatus).toBe(PaymentStatus.Paid);
    expect(paid.needsRefund).toBe(false);
    expect((await db.getRepository(Spot).findOneByOrFail({ id: paid.spotId })).state).toBe(
      SpotState.Sold,
    );
  });

  it('ignores an expired event after payment', async () => {
    const { order } = await pendingOrder();
    await deliver(stripeEvent('checkout.session.completed', sessionObject(order.id))).expect(200);
    await deliver(stripeEvent('checkout.session.expired', sessionObject(order.id))).expect(200);
    expect((await reload(order.id)).paymentStatus).toBe(PaymentStatus.Paid);
  });

  it('refunds a late payment when the spot was sold to someone else, never overselling', async () => {
    const first = await pendingOrder(1);
    const piLate = uniq('pi_');
    // The reservation runs out and the sweeper frees the spot.
    await app.get(ReservationSweeperJob).run(new Date(Date.now() + 60 * 60_000));
    // Someone else buys the spot.
    const other = await makeCompleteParticipant(db, first.role);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, other.id, 3600);
    const second = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .expect(200);
    await deliver(
      stripeEvent('checkout.session.completed', sessionObject(second.body.orderId)),
    ).expect(200);

    // Now the first fan's payment lands.
    await deliver(
      stripeEvent(
        'checkout.session.completed',
        sessionObject(first.order.id, { payment_intent: piLate }),
      ),
    ).expect(200);
    const late = await reload(first.order.id);
    expect(late).toMatchObject({ paymentStatus: PaymentStatus.Paid, needsRefund: true });
    expect(stripe.refunds).toEqual([
      { paymentIntentId: piLate, idempotencyKey: `refund:${first.order.id}`, amountCents: 2500 },
    ]);
    expect(
      await db.getRepository(Spot).countBy({ roleId: first.role.id, state: SpotState.Sold }),
    ).toBe(1);
    expect(
      await db
        .getRepository(Order)
        .countBy({ roleId: first.role.id, paymentStatus: PaymentStatus.Paid, needsRefund: false }),
    ).toBe(1);

    await sendOutbox();
    expect(emailsTo(first.email, 'X07')).toHaveLength(1);
    expect(emailsTo(first.email, 'F01')).toHaveLength(0);

    // Stripe confirms the refund.
    await deliver(
      stripeEvent('charge.refunded', {
        id: uniq('ch_'),
        object: 'charge',
        payment_intent: piLate,
        amount_refunded: 2500,
      }),
    ).expect(200);
    expect(await reload(first.order.id)).toMatchObject({
      paymentStatus: PaymentStatus.Refunded,
      refundedCents: 2500,
    });
    expect(
      await db.getRepository(Refund).findOneByOrFail({ orderId: first.order.id }),
    ).toMatchObject({
      reason: RefundReason.LatePayment,
      status: RefundStatus.Succeeded,
    });
    await sendOutbox();
    expect(emailsTo(first.email, 'X08')).toHaveLength(1);
  });

  it('links a payment to the fan after they moved on to a newer order, and refunds a second payment', async () => {
    const { role, participant, order: first, token, email } = await pendingOrder(2);
    const pay = () => request(server()).post('/api/checkout').set('X-Participant-Token', token);
    // Tab A is paying on Stripe; tab B's cancel released the order before Stripe knew.
    await app.get(CheckoutService).release(first.id);
    const second = (await pay().expect(200)).body.orderId as string;
    const secondSession = (await orderWithSession(second)).stripeCheckoutSessionId!;

    // Tab A's payment lands.
    const piFirst = uniq('pi_');
    await deliver(
      stripeEvent(
        'checkout.session.completed',
        sessionObject(first.id, { payment_intent: piFirst }),
      ),
    ).expect(200);
    expect(await reload(first.id)).toMatchObject({
      paymentStatus: PaymentStatus.Paid,
      needsRefund: false,
    });
    expect(await reload(second)).toMatchObject({ paymentStatus: PaymentStatus.Expired });
    expect(stripe.expired).toContain(secondSession);
    const linked = await db.getRepository(Participant).findOneByOrFail({ id: participant.id });
    expect(linked).toMatchObject({ orderId: first.id, materialsStatus: 'submitted' });
    const materials = await db.getRepository(Material).findBy({ participantId: participant.id });
    expect(materials.every((m) => m.accessState === MaterialAccessState.Available)).toBe(true);
    const spots = await db.getRepository(Spot).findBy({ roleId: role.id });
    expect(spots.filter((s) => s.state === SpotState.Sold)).toHaveLength(1);
    expect(spots.filter((s) => s.state === SpotState.Available)).toHaveLength(1);
    // The fan is not offered a second charge.
    expect((await pay().expect(409)).body.error).toBe('already_paid');

    // Tab B was paid too before its session could be expired: refunded, no second spot.
    const piSecond = uniq('pi_');
    await deliver(
      stripeEvent(
        'checkout.session.completed',
        sessionObject(second, { payment_intent: piSecond }),
      ),
    ).expect(200);
    expect(await reload(second)).toMatchObject({
      paymentStatus: PaymentStatus.Paid,
      needsRefund: true,
    });
    expect(stripe.refunds).toMatchObject([
      { paymentIntentId: piSecond, idempotencyKey: `refund:${second}` },
    ]);
    expect(await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Sold })).toBe(
      1,
    );
    expect(
      (await db.getRepository(Participant).findOneByOrFail({ id: participant.id })).orderId,
    ).toBe(first.id);
    await sendOutbox();
    expect(emailsTo(email, 'F01')).toHaveLength(1);
    expect(emailsTo(email, 'X07')).toHaveLength(1);
  });

  it('never builds a protocol-relative casting link', async () => {
    const { order, creator, viewToken } = await pendingOrder();
    await db.getRepository(Creator).update(creator.id, { slug: null });
    const res = await request(server())
      .get(`/api/orders/${order.id}/status`)
      .query({ t: viewToken })
      .expect(200);
    expect(res.body.castingPath).toBe('/');
  });

  it('refunds a late payment after casting closed', async () => {
    const { order, project } = await pendingOrder(2);
    await app.get(ReservationSweeperJob).run(new Date(Date.now() + 60 * 60_000));
    await db.query(`UPDATE "projects" SET "status" = 'in_production' WHERE "id" = $1`, [
      project.id,
    ]);
    await deliver(stripeEvent('checkout.session.completed', sessionObject(order.id))).expect(200);
    expect(await reload(order.id)).toMatchObject({
      paymentStatus: PaymentStatus.Paid,
      needsRefund: true,
    });
    expect(stripe.refunds).toHaveLength(1);
  });

  it('puts a fully refunded spot back on sale, but not after a partial refund', async () => {
    const { order, role } = await pendingOrder();
    const pi = uniq('pi_');
    await deliver(
      stripeEvent('checkout.session.completed', sessionObject(order.id, { payment_intent: pi })),
    ).expect(200);
    const refund = (amount: number) =>
      deliver(
        stripeEvent('charge.refunded', {
          id: uniq('ch_'),
          object: 'charge',
          payment_intent: pi,
          amount_refunded: amount,
        }),
      ).expect(200);
    const spot = () => db.getRepository(Spot).findOneByOrFail({ id: order.spotId });

    await refund(1000);
    expect((await spot()).state).toBe(SpotState.Sold);
    await refund(2500);
    expect(await spot()).toMatchObject({ state: SpotState.Available, orderId: null });
    expect((await reload(order.id)).paymentStatus).toBe(PaymentStatus.Refunded);

    // Another fan can buy it.
    const next = await makeCompleteParticipant(db, role);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, next.id, 3600);
    await request(server()).post('/api/checkout').set('X-Participant-Token', token).expect(200);
  });

  it('records partial refunds and disputes', async () => {
    const { order } = await pendingOrder();
    const pi = uniq('pi_');
    await deliver(
      stripeEvent('checkout.session.completed', sessionObject(order.id, { payment_intent: pi })),
    ).expect(200);
    await deliver(
      stripeEvent('charge.refunded', {
        id: 'ch_x',
        object: 'charge',
        payment_intent: pi,
        amount_refunded: 1000,
      }),
    ).expect(200);
    expect(await reload(order.id)).toMatchObject({
      paymentStatus: PaymentStatus.Paid,
      refundedCents: 1000,
    });
    await deliver(
      stripeEvent('charge.dispute.created', {
        id: 'dp_x',
        object: 'dispute',
        payment_intent: pi,
      }),
    ).expect(200);
    expect((await reload(order.id)).paymentStatus).toBe(PaymentStatus.Disputed);
  });

  it('sends F02 for a delayed payment method and fulfils on async success', async () => {
    const { order, email } = await pendingOrder();
    await deliver(
      stripeEvent(
        'checkout.session.completed',
        sessionObject(order.id, { payment_status: 'unpaid' }),
      ),
    ).expect(200);
    expect((await reload(order.id)).paymentStatus).toBe(PaymentStatus.Pending);
    await deliver(
      stripeEvent('checkout.session.async_payment_succeeded', sessionObject(order.id)),
    ).expect(200);
    expect((await reload(order.id)).paymentStatus).toBe(PaymentStatus.Paid);
    await sendOutbox();
    expect(emailsTo(email, 'F02')).toHaveLength(1);
    expect(emailsTo(email, 'F01')).toHaveLength(1);
  });

  it('routes account.updated to Stripe Connect readiness', async () => {
    const creator = await makeCreator(db, { stripeAccountId: uniq('acct_'), stripeReady: false });
    await deliver(
      stripeEvent('account.updated', {
        id: creator.stripeAccountId,
        object: 'account',
        details_submitted: true,
        charges_enabled: true,
        payouts_enabled: true,
        capabilities: { transfers: 'active' },
        requirements: { currently_due: [], past_due: [], disabled_reason: null },
      }),
    ).expect(200);
    expect((await db.getRepository(Creator).findOneByOrFail({ id: creator.id })).stripeReady).toBe(
      true,
    );
  });
});
