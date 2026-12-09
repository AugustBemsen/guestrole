import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  ActionTokenPurpose,
  MaterialsStatus,
  PaymentStatus,
  ProjectStatus,
  SpotState,
} from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { ActionTokensService } from '../src/modules/auth/action-tokens.service';
import { ReservationSweeperJob } from '../src/modules/checkout/reservation-sweeper.job';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import type { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StripeGateway } from '../src/modules/stripe/stripe.gateway';
import { FakeStripe } from './fake-stripe';
import { makeCompleteParticipant, makeCreator, makeProject, makeRole } from './fixtures';

const MINUTE = 60_000;

// GR-14: checkout with atomic spot reservation.
describe('checkout (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let stripe: FakeStripe;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
  });
  beforeEach(() => {
    stripe = new FakeStripe();
    stripe.install(app.get(StripeGateway));
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();

  async function openRole(roleOverrides: Partial<Role> = {}, projectOverrides = {}) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
      ...projectOverrides,
    });
    const role = await makeRole(db, project.id, { priceCents: 1999, ...roleOverrides });
    return { creator, project, role };
  }

  async function fan(role: Role) {
    const participant = await makeCompleteParticipant(db, role);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, participant.id, 3600);
    return { participant, token };
  }

  const pay = (token: string, body: object = {}) =>
    request(server()).post('/api/checkout').set('X-Participant-Token', token).send(body);

  const orderOf = (id: string) =>
    db
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect(['o.buyerEmail', 'o.stripeCheckoutSessionId'])
      .where('o.id = :id', { id })
      .getOneOrFail();

  it('reserves a spot, prices on the server and opens a Stripe session', async () => {
    const { creator, project, role } = await openRole();
    const { participant, token } = await fan(role);
    const started = Date.now();

    // A tampered body is ignored: price, commission and spot come from the server.
    const res = await pay(token, { priceCents: 1, grossCents: 1, spotId: 'x' }).expect(200);
    expect(res.body.url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    expect(res.body.reused).toBe(false);

    const order = await orderOf(res.body.orderId);
    expect(order).toMatchObject({
      roleId: role.id,
      paymentStatus: PaymentStatus.Pending,
      grossCents: 1999,
      commissionCents: 200,
      currency: 'usd',
      buyerEmail: participant.email,
    });
    expect(order.roleSnapshot).toMatchObject({
      roleId: role.id,
      name: role.name,
      priceCents: 1999,
      creatorDisplayName: creator.displayName,
      projectTitle: project.title,
    });

    const spot = await db.getRepository(Spot).findOneByOrFail({ id: order.spotId });
    expect(spot.state).toBe(SpotState.Reserved);
    expect(spot.orderId).toBe(order.id);

    const session = stripe.sessions.get(order.stripeCheckoutSessionId!)!;
    expect(session.input).toMatchObject({
      orderId: order.id,
      amountCents: 1999,
      currency: 'usd',
      customerEmail: participant.email,
    });
    // Stripe needs at least 30 minutes; the spot is held a little longer for late webhooks.
    const stripeWindow = session.input.expiresAt.getTime() - started;
    expect(stripeWindow).toBeGreaterThanOrEqual(30 * MINUTE);
    expect(stripeWindow).toBeLessThan(32 * MINUTE);
    expect(spot.reservedUntil!.getTime()).toBeGreaterThan(session.input.expiresAt.getTime());
    expect(session.input.successUrl).toContain(`/order/${order.id}/status?t=`);
    // Back to the public role page: /{slug}/{projectShortId}/roles/{roleId} (GR-11).
    expect(project.shortId).toMatch(/^[0-9A-Za-z]{8}$/);
    expect(session.input.cancelUrl).toMatch(
      new RegExp(`/[a-z][a-z0-9-]+/${project.shortId}/roles/${role.id}/checkout\\?cancelled=1$`),
    );

    const draft = await db.getRepository(Participant).findOneByOrFail({ id: participant.id });
    expect(draft.orderId).toBe(order.id);
    expect(draft.materialsStatus).toBe(MaterialsStatus.Submitted);
    // Order creation does not lock the role; payment does (GR-15).
    expect(await db.getRepository(Spot).countBy({ roleId: role.id })).toBe(1);
  });

  it('reuses the open session when the fan returns to Pay', async () => {
    const { role } = await openRole({ totalSpots: 3 });
    const { token } = await fan(role);
    const first = await pay(token).expect(200);
    const again = await pay(token).expect(200);
    expect(again.body).toMatchObject({
      orderId: first.body.orderId,
      url: first.body.url,
      reused: true,
    });
    expect(stripe.sessions.size).toBe(1);
    expect(
      await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Reserved }),
    ).toBe(1);
  });

  it('sells the last spot to exactly one of 20 concurrent buyers', async () => {
    const { role } = await openRole({ totalSpots: 1 });
    const fans = await Promise.all(Array.from({ length: 20 }, () => fan(role)));
    const results = await Promise.all(fans.map((f) => pay(f.token)));
    const ok = results.filter((r) => r.status === 200);
    const soldOut = results.filter((r) => r.status === 409 && r.body.error === 'sold_out');
    expect(ok).toHaveLength(1);
    expect(soldOut).toHaveLength(19);
    expect(await db.getRepository(Order).countBy({ roleId: role.id })).toBe(1);
  });

  it('refuses incomplete drafts and closed projects', async () => {
    const { role } = await openRole();
    const { token } = await fan(role);
    const { participant: p2 } = await fan(role);
    await db.query(
      `UPDATE "materials" SET "deleted_at" = now() WHERE "participant_id" = $1 AND "slot" = 'photo_selfie'`,
      [p2.id],
    );
    const t2 = (
      await app.get(ActionTokensService).issue(ActionTokenPurpose.ParticipantDraft, p2.id, 3600)
    ).token;
    const incomplete = await pay(t2).expect(422);
    expect(incomplete.body.completeness.missingSlots).toEqual(['photo_selfie']);

    await db.query(
      `UPDATE "projects" SET "closes_at" = now() - interval '1 minute' WHERE "id" = $1`,
      [role.projectId],
    );
    const closed = await pay(token).expect(409);
    expect(closed.body.error).toBe('project_closed');
  });

  it('releases the reservation on cancel so the fan can retry', async () => {
    const { role } = await openRole();
    const { token } = await fan(role);
    const first = await pay(token).expect(200);

    const cancelled = await request(server())
      .post('/api/checkout/cancel')
      .set('X-Participant-Token', token)
      .expect(200);
    expect(cancelled.body).toEqual({ released: true });
    expect((await orderOf(first.body.orderId)).paymentStatus).toBe(PaymentStatus.Expired);
    expect(stripe.expired).toHaveLength(1);
    expect(
      await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Available }),
    ).toBe(1);

    const retry = await pay(token).expect(200);
    expect(retry.body.orderId).not.toBe(first.body.orderId);
  });

  it('keeps the reservation when the fan cancels in one tab after paying in another', async () => {
    const { role } = await openRole();
    const { participant, token } = await fan(role);
    const first = await pay(token).expect(200);
    const order = await orderOf(first.body.orderId);
    expect(order.participantId).toBe(participant.id);
    // Tab A finished paying on Stripe; the webhook has not landed yet.
    stripe.sessions.get(order.stripeCheckoutSessionId!)!.status = 'complete';

    const cancelled = await request(server())
      .post('/api/checkout/cancel')
      .set('X-Participant-Token', token)
      .expect(200);
    expect(cancelled.body).toEqual({
      released: false,
      paymentProcessing: true,
      orderId: order.id,
    });
    expect((await orderOf(order.id)).paymentStatus).toBe(PaymentStatus.Pending);
    expect(await db.getRepository(Spot).findOneByOrFail({ id: order.spotId })).toMatchObject({
      state: SpotState.Reserved,
      orderId: order.id,
    });
    // Pressing Pay again says the payment is processing instead of charging twice.
    expect((await pay(token).expect(409)).body.error).toBe('payment_processing');
  });

  it('frees the spot if Stripe fails to open a session', async () => {
    const { role } = await openRole();
    const { token } = await fan(role);
    stripe.failNextSession = true;
    const res = await pay(token).expect(502);
    expect(res.body.error).toBe('payment_provider_error');
    expect(
      await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Available }),
    ).toBe(1);
    expect(
      await db
        .getRepository(Order)
        .countBy({ roleId: role.id, paymentStatus: PaymentStatus.Failed }),
    ).toBe(1);
    await pay(token).expect(200);
  });

  it('sweeps expired reservations but never a paid order', async () => {
    const { role } = await openRole({ totalSpots: 2 });
    const a = await fan(role);
    const b = await fan(role);
    const orderA = (await pay(a.token).expect(200)).body.orderId;
    const orderB = (await pay(b.token).expect(200)).body.orderId;
    // B paid (as GR-15 will record it).
    await db.getRepository(Order).update(orderB, { paymentStatus: PaymentStatus.Paid });

    const sweeper = app.get(ReservationSweeperJob);
    expect(await sweeper.run(new Date())).toBe(0);
    const later = new Date(Date.now() + 40 * MINUTE);
    expect(await sweeper.run(later)).toBeGreaterThanOrEqual(1);

    expect((await orderOf(orderA)).paymentStatus).toBe(PaymentStatus.Expired);
    expect((await orderOf(orderB)).paymentStatus).toBe(PaymentStatus.Paid);
    const spots = await db.getRepository(Spot).findBy({ roleId: role.id });
    expect(spots.map((s) => s.state).sort()).toEqual([SpotState.Available, SpotState.Reserved]);
  });

  it('refuses a second checkout after payment', async () => {
    const { role } = await openRole({ totalSpots: 2 });
    const { token } = await fan(role);
    const { orderId } = (await pay(token).expect(200)).body;
    await db.getRepository(Order).update(orderId, { paymentStatus: PaymentStatus.Paid });
    const res = await pay(token).expect(409);
    expect(res.body.error).toBe('already_paid');
  });
});
