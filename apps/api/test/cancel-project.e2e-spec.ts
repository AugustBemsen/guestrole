import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  ActionTokenPurpose,
  GiftClaimStatus,
  MaterialAccessState,
  PaymentStatus,
  ProjectStatus,
  REFUND_MAX_ATTEMPTS,
  RefundReason,
  RefundStatus,
  SpotState,
} from '@guestrole/shared';
import request from 'supertest';
import { DataSource, In } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { ActionTokensService } from '../src/modules/auth/action-tokens.service';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import { EmailProvider } from '../src/modules/emails/email.provider';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { DomainEvent } from '../src/modules/events/entities/domain-event.entity';
import { Gift } from '../src/modules/gifts/entities/gift.entity';
import { Material } from '../src/modules/materials/entities/material.entity';
import { MediaService } from '../src/modules/materials/media.service';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Refund } from '../src/modules/payments/entities/refund.entity';
import { requestRefund } from '../src/modules/payments/refunds';
import { RefundsService } from '../src/modules/payments/refunds.service';
import { Project } from '../src/modules/projects/entities/project.entity';
import { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { PublicImagesService } from '../src/modules/storage/public-images.service';
import { StripeGateway } from '../src/modules/stripe/stripe.gateway';
import { User } from '../src/modules/users/entities/user.entity';
import { FakeStripe } from './fake-stripe';
import {
  accessTokenFor,
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
  uniq,
} from './fixtures';
import { signed, stripeEvent, testWebhookSecret } from './stripe-events';

const SECRET = testWebhookSecret();

// GR-24: cancel a live project (refunds, emails, materials), delete a draft.
describe('cancel project (e2e)', () => {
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
  const sendOutbox = async () => {
    await app.get(EmailOutboxJob).run(500);
    await app.get(EmailOutboxJob).run(500);
  };
  const deliver = (event: object) => {
    const { payload, header } = signed(event, SECRET);
    return request(server())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', header)
      .send(payload);
  };
  const mails = (key: string) => outbox.filter((m) => m.idempotencyKey === key);

  /**
   * A live project with 2 paid personal fans (one paid 3000), a claimed and an unclaimed gift, a fan on Stripe,
   * and one paid order on a role deleted later. 5 paid orders in all.
   */
  async function liveProject(status: ProjectStatus = ProjectStatus.InProduction) {
    const creator = await makeCreator(db);
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
      title: `Heist ${uniq()}`,
    });
    const role = await makeRole(db, project.id, { totalSpots: 8, priceCents: 2500 });
    const oldRole = await makeRole(db, project.id, { totalSpots: 1, priceCents: 2000 });
    const spots = await db
      .getRepository(Spot)
      .find({ where: { roleId: role.id }, order: { spotNumber: 'ASC' } });

    const paid = async (
      r: Role,
      spot: Spot,
      extra: { grossCents?: number; isGift?: boolean; buyerEmail?: string } = {},
    ) => {
      const participant = await makeCompleteParticipant(db, r);
      const order = await occupySpot(db, r, spot, SpotState.Sold);
      await db.getRepository(Order).update(order.id, {
        participantId: participant.id,
        buyerEmail: participant.email!,
        stripePaymentIntentId: uniq('pi_'),
        stripeFeeCents: 103,
        ...extra,
      });
      await db.getRepository(Participant).update(participant.id, { orderId: order.id });
      await db
        .getRepository(Material)
        .update({ participantId: participant.id }, { accessState: MaterialAccessState.Available });
      return {
        participant,
        order: await db.getRepository(Order).findOneByOrFail({ id: order.id }),
      };
    };
    const fanA = await paid(role, spots[0]);
    const fanB = await paid(role, spots[1], { grossCents: 3000 });
    const claimed = await paid(role, spots[2], {
      isGift: true,
      buyerEmail: `buyer-${uniq()}@test.local`,
    });
    await db
      .getRepository(Gift)
      .insert({ orderId: claimed.order.id, claimStatus: GiftClaimStatus.Claimed });
    const unclaimedOrder = await occupySpot(db, role, spots[3], SpotState.Sold);
    const unclaimedBuyer = `buyer-${uniq()}@test.local`;
    await db.getRepository(Order).update(unclaimedOrder.id, {
      isGift: true,
      buyerEmail: unclaimedBuyer,
      stripePaymentIntentId: uniq('pi_'),
    });
    await db.getRepository(Gift).insert({
      orderId: unclaimedOrder.id,
      claimStatus: GiftClaimStatus.Unclaimed,
      recipientEmail: `never-${uniq()}@test.local`,
    });
    const oldRoleSpot = await db.getRepository(Spot).findOneByOrFail({ roleId: oldRole.id });
    const onOldRole = await paid(oldRole, oldRoleSpot);
    await db.getRepository(Role).softDelete(oldRole.id);

    // A fan on Stripe right now.
    const onStripe = await makeCompleteParticipant(db, role);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, onStripe.id, 3600);
    const checkout = (
      await request(server()).post('/api/checkout').set('X-Participant-Token', token).expect(200)
    ).body;

    await db.getRepository(Project).update(project.id, { status });
    const paidIds = [
      fanA.order.id,
      fanB.order.id,
      claimed.order.id,
      unclaimedOrder.id,
      onOldRole.order.id,
    ];
    return {
      creator,
      auth,
      project,
      role,
      fanA,
      fanB,
      claimed,
      unclaimedOrder,
      unclaimedBuyer,
      onOldRole,
      onStripe,
      checkout,
      paidIds,
    };
  }

  const cancel = (auth: string, id: string, confirmTitle: string) =>
    request(server())
      .post(`/api/projects/${id}/cancel`)
      .set('Authorization', auth)
      .send({ confirmTitle });

  it('CM05 preview: paid orders, gifts, pending checkouts and refund totals', async () => {
    const { auth, project } = await liveProject();
    const res = await request(server())
      .get(`/api/projects/${project.id}/cancel`)
      .set('Authorization', auth)
      .expect(200);
    expect(res.body).toEqual({
      status: 'in_production',
      title: project.title,
      paidOrders: 5,
      gifts: 2,
      pendingCheckouts: 1,
      // 2500 + 3000 + 2500 + 2500 + 2000: full refunds, the platform absorbs the Stripe fee.
      refundTotals: [{ currency: 'usd', amountCents: 12500 }],
      refundPolicy: 'full',
    });
  });

  it('asks for the title, refuses drafts and other creators', async () => {
    const live = await liveProject(ProjectStatus.CastingOpen);
    const wrong = await cancel(live.auth, live.project.id, 'Heist').expect(422);
    expect(wrong.body.error).toBe('title_mismatch');
    await cancel(live.auth, live.project.id, '').expect(422);
    expect((await db.getRepository(Project).findOneByOrFail({ id: live.project.id })).status).toBe(
      ProjectStatus.CastingOpen,
    );

    const other = await makeCreator(db);
    const otherAuth = `Bearer ${await accessTokenFor(app, other)}`;
    await cancel(otherAuth, live.project.id, live.project.title!).expect(404);
    await request(server())
      .get(`/api/projects/${live.project.id}/cancel`)
      .set('Authorization', otherAuth)
      .expect(404);

    const draft = await makeProject(db, other.id);
    expect((await cancel(otherAuth, draft.id, draft.title!).expect(409)).body.error).toBe(
      'project_is_draft',
    );
    const released = await makeProject(db, other.id, { status: ProjectStatus.Released });
    expect((await cancel(otherAuth, released.id, released.title!).expect(409)).body.error).toBe(
      'InvalidTransition',
    );
  });

  it('cancels: every paid order refunded once even if the job runs again, checkouts released, materials revoked', async () => {
    const live = await liveProject();
    const media = app.get(MediaService);
    const material = await db
      .getRepository(Material)
      .findOneByOrFail({ participantId: live.fanA.participant.id, slot: 'photo_selfie' });
    await expect(
      media.createDownloadUrl(material.id, { kind: 'creator', creatorId: live.creator.id }),
    ).resolves.toBeTruthy();

    // Typed loosely: case and spacing don't matter.
    const res = await cancel(
      live.auth,
      live.project.id,
      `  ${live.project.title!.toUpperCase()} `,
    ).expect(200);
    expect(res.body).toMatchObject({ status: 'cancelled', editableFields: [] });
    expect(res.body.cancelledAt).toBeTruthy();

    // The job runs twice more (and a second worker at the same time): still one refund per order.
    const refunds = app.get(RefundsService);
    await Promise.all([refunds.processDue(), refunds.processDue()]);
    await refunds.processDue();
    const mine = stripe.refunds.filter((r) =>
      live.paidIds.some((id) => r.idempotencyKey === `refund:${id}`),
    );
    expect(mine).toHaveLength(5);
    expect(new Set(mine.map((r) => r.idempotencyKey)).size).toBe(5);
    expect(mine.find((r) => r.idempotencyKey === `refund:${live.fanB.order.id}`)?.amountCents).toBe(
      3000,
    );
    const rows = await db.getRepository(Refund).findBy({ orderId: In(live.paidIds) });
    expect(rows).toHaveLength(5);
    expect(
      rows.every(
        (r) => r.status === RefundStatus.Requested && r.reason === RefundReason.ProjectCancelled,
      ),
    ).toBe(true);
    expect(rows.every((r) => r.stripeRefundId && r.requestedAt)).toBe(true);

    // The fan on Stripe: order expired, session expired, spot free.
    const pending = await db.getRepository(Order).findOneByOrFail({ id: live.checkout.orderId });
    expect(pending.paymentStatus).toBe(PaymentStatus.Expired);
    expect(stripe.expired).toHaveLength(1);
    expect(await db.getRepository(Refund).countBy({ orderId: pending.id })).toBe(0);

    // The creator lost access at once; the fan keeps theirs.
    expect(
      await db.getRepository(Material).countBy({
        participantId: live.fanA.participant.id,
        accessState: MaterialAccessState.Revoked,
      }),
    ).toBeGreaterThan(0);
    await expect(
      media.createDownloadUrl(material.id, { kind: 'creator', creatorId: live.creator.id }),
    ).rejects.toMatchObject({
      response: { error: 'not_available' },
    });
    await expect(
      media.createDownloadUrl(material.id, {
        kind: 'participant',
        participantId: live.fanA.participant.id,
      }),
    ).resolves.toBeTruthy();

    // Again (double click): no change, no second event.
    await cancel(live.auth, live.project.id, 'anything').expect(200);
    const events = await db
      .getRepository(DomainEvent)
      .findBy({ aggregateId: live.project.id, type: 'project.cancelled' });
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({
      from: 'in_production',
      refunds: 5,
      releasedCheckouts: 1,
    });

    // The creator is free to start again.
    await request(server())
      .post('/api/projects')
      .set('Authorization', live.auth)
      .send({ title: 'Next one' })
      .expect(201);
  });

  it('emails: C-E12, X05 to the cast, X06 to gift buyers, X07 then X08 per refund', async () => {
    const live = await liveProject();
    await cancel(live.auth, live.project.id, live.project.title!).expect(200);
    await sendOutbox();
    await sendOutbox();

    const creatorUser = await db.getRepository(User).findOneByOrFail({ id: live.creator.userId! });
    const ce12 = mails(`project:${live.project.id}:C-E12:cancelled`);
    expect(ce12).toHaveLength(1);
    expect(ce12[0].to).toBe(creatorUser.email);
    expect(ce12[0].text).toMatch(/5 paid orders are being refunded \(\$125\.00\)/);

    const x05A = mails(`order:${live.fanA.order.id}:X05`);
    expect(x05A.map((m) => m.to)).toEqual([live.fanA.participant.email]);
    expect(x05A[0].text).toMatch(/refunded \$25\.00/);
    expect(mails(`order:${live.fanB.order.id}:X05`)[0].text).toMatch(/refunded \$30\.00/);
    expect(mails(`order:${live.onOldRole.order.id}:X05`)).toHaveLength(1);

    // Claimed gift: X06 to the buyer, X05 without the price to the recipient.
    const buyer = await db
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect('o.buyerEmail')
      .where('o.id = :id', { id: live.claimed.order.id })
      .getOneOrFail();
    expect(mails(`order:${live.claimed.order.id}:X06`).map((m) => m.to)).toEqual([
      buyer.buyerEmail,
    ]);
    const recipient = mails(`order:${live.claimed.order.id}:X05`);
    expect(recipient.map((m) => m.to)).toEqual([live.claimed.participant.email]);
    expect(recipient[0].text).not.toMatch(/\$/);
    expect(recipient[0].text).toMatch(/gave you this gift/);
    // Unclaimed gift: only the buyer hears.
    expect(mails(`order:${live.unclaimedOrder.id}:X06`).map((m) => m.to)).toEqual([
      live.unclaimedBuyer,
    ]);
    expect(mails(`order:${live.unclaimedOrder.id}:X05`)).toHaveLength(0);
    // The fan who never paid gets nothing about the cancel.
    expect(
      outbox.some(
        (m) => m.to === live.onStripe.email && ['X05', 'X06', 'X07'].includes(m.template),
      ),
    ).toBe(false);

    for (const id of live.paidIds) expect(mails(`order:${id}:X07`)).toHaveLength(1);

    // F06 order status shows the refund on its way.
    const { token: viewB } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.OrderView, live.fanB.order.id, 3600);
    const statusOf = async () =>
      (
        await request(server())
          .get(`/api/orders/${live.fanB.order.id}/status`)
          .query({ t: viewB })
          .expect(200)
      ).body.status;
    expect(await statusOf()).toBe('refunding');
    expect(mails(`order:${live.fanB.order.id}:X07`)[0].text).toMatch(/\$30\.00/);

    // Stripe confirms one refund: refunded, X08 once even if Stripe sends the event twice.
    const orderB = await db
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect('o.stripePaymentIntentId')
      .where('o.id = :id', { id: live.fanB.order.id })
      .getOneOrFail();
    const refunded = stripeEvent('charge.refunded', {
      id: uniq('ch_'),
      object: 'charge',
      payment_intent: orderB.stripePaymentIntentId,
      amount_refunded: 3000,
    });
    await deliver(refunded).expect(200);
    await deliver(
      stripeEvent('charge.refunded', {
        id: uniq('ch_'),
        object: 'charge',
        payment_intent: orderB.stripePaymentIntentId,
        amount_refunded: 3000,
      }),
    ).expect(200);
    expect(await db.getRepository(Order).findOneByOrFail({ id: live.fanB.order.id })).toMatchObject(
      {
        paymentStatus: PaymentStatus.Refunded,
        refundedCents: 3000,
      },
    );
    const refundB = await db.getRepository(Refund).findOneByOrFail({ orderId: live.fanB.order.id });
    expect(refundB.status).toBe(RefundStatus.Succeeded);
    expect(refundB.succeededAt).toBeInstanceOf(Date);
    expect(await statusOf()).toBe('refunded');
    await sendOutbox();
    expect(mails(`order:${live.fanB.order.id}:X08`)).toHaveLength(1);
    expect(mails(`order:${live.fanA.order.id}:X08`)).toHaveLength(0);
  });

  it('retries a refund Stripe refused, then fails it for an admin after the last attempt', async () => {
    const live = await liveProject();
    stripe.failRefunds = 100;
    await cancel(live.auth, live.project.id, live.project.title!).expect(200);
    const refunds = app.get(RefundsService);
    const id = live.fanA.order.id;
    let row = await db.getRepository(Refund).findOneByOrFail({ orderId: id });
    expect(row).toMatchObject({
      status: RefundStatus.Pending,
      attempts: 1,
      lastError: 'Stripe is down',
    });
    expect(row.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    // Not due yet: nothing is sent.
    await refunds.processDue({ orderIds: [id] });
    expect((await db.getRepository(Refund).findOneByOrFail({ orderId: id })).attempts).toBe(1);

    // Stripe back: the next due run sends it.
    stripe.failRefunds = 0;
    await refunds.processDue({ orderIds: [id], now: new Date(Date.now() + 2 * 60_000) });
    row = await db.getRepository(Refund).findOneByOrFail({ orderId: id });
    expect(row).toMatchObject({ status: RefundStatus.Requested, attempts: 2, lastError: null });

    // Another order keeps failing until it runs out of attempts.
    stripe.failRefunds = 100;
    const other = live.fanB.order.id;
    for (let i = 0; i < REFUND_MAX_ATTEMPTS + 2; i++) {
      await refunds.processDue({
        orderIds: [other],
        now: new Date(Date.now() + (i + 1) * 3_600_000),
      });
    }
    row = await db.getRepository(Refund).findOneByOrFail({ orderId: other });
    expect(row).toMatchObject({ status: RefundStatus.Failed, attempts: REFUND_MAX_ATTEMPTS });
    expect(
      await db
        .getRepository(DomainEvent)
        .countBy({ aggregateId: other, type: 'order.refund_failed' }),
    ).toBe(1);
  });

  it('a run for some orders leaves the others alone', async () => {
    const live = await liveProject();
    stripe.failRefunds = 100;
    await cancel(live.auth, live.project.id, live.project.title!).expect(200);
    stripe.failRefunds = 0;
    const later = new Date(Date.now() + 10 * 60_000);
    await app.get(RefundsService).processDue({ orderIds: [live.fanA.order.id], now: later });
    expect(stripe.refunds.map((r) => r.idempotencyKey)).toEqual([`refund:${live.fanA.order.id}`]);
    expect(
      await db
        .getRepository(Refund)
        .countBy({ orderId: In(live.paidIds), status: RefundStatus.Pending }),
    ).toBe(4);
  });

  it('marks a refund failed when Stripe reports it failed later', async () => {
    const live = await liveProject();
    await cancel(live.auth, live.project.id, live.project.title!).expect(200);
    const row = await db.getRepository(Refund).findOneByOrFail({ orderId: live.fanA.order.id });
    await deliver(
      stripeEvent('charge.refund.updated', {
        id: row.stripeRefundId,
        object: 'refund',
        status: 'failed',
        failure_reason: 'expired_or_canceled_card',
      }),
    ).expect(200);
    expect(await db.getRepository(Refund).findOneByOrFail({ id: row.id })).toMatchObject({
      status: RefundStatus.Failed,
      lastError: 'expired_or_canceled_card',
    });
  });

  it('requestRefund is one per order', async () => {
    const live = await liveProject();
    const first = await db.transaction((em) =>
      requestRefund(em, live.fanA.order.id, RefundReason.ProjectCancelled),
    );
    const again = await db.transaction((em) =>
      requestRefund(em, live.fanA.order.id, RefundReason.ProjectCancelled),
    );
    expect(first?.amountCents).toBe(2500);
    expect(again).toBeNull();
  });

  it('CM07 delete draft: drafts only, artwork files deleted', async () => {
    const creator = await makeCreator(db);
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const draft = await makeProject(db, creator.id, { artworkKey: `pa/projects/x/${uniq()}.jpg` });
    const role = await makeRole(db, draft.id);
    const roleKey = `pa/roles/${role.id}/${uniq()}.jpg`;
    await db.getRepository(Role).update(role.id, { artworkKey: roleKey });
    const removed = vi.spyOn(app.get(PublicImagesService), 'remove');
    await request(server())
      .delete(`/api/projects/${draft.id}`)
      .set('Authorization', auth)
      .expect(204);
    const keys = removed.mock.calls.map(([key]) => key);
    expect(keys).toContain(roleKey);
    expect(keys.some((k) => k?.startsWith('pa/projects/x/'))).toBe(true);
    removed.mockRestore();
    expect(await db.getRepository(Project).findOneBy({ id: draft.id })).toBeNull();

    const live = await liveProject();
    expect(
      (
        await request(server())
          .delete(`/api/projects/${live.project.id}`)
          .set('Authorization', live.auth)
          .expect(409)
      ).body.error,
    ).toBe('InvalidTransition');
  });
});
