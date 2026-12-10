import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  ActionTokenPurpose,
  PaymentStatus,
  PayoutRecordStatus,
  PayoutStatus,
  ProjectStatus,
  RefundReason,
} from '@guestrole/shared';
import * as argon2 from 'argon2';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { ActionTokensService } from '../src/modules/auth/action-tokens.service';
import type { Creator } from '../src/modules/creators/creator.entity';
import { EarningsNoticeJob } from '../src/modules/earnings/earnings-notice.job';
import { PayoutsService } from '../src/modules/earnings/payouts.service';
import { formatReport, reconcileProject } from '../src/modules/earnings/reconcile';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { Order } from '../src/modules/orders/entities/order.entity';
import { RefundsService } from '../src/modules/payments/refunds.service';
import { requestRefund } from '../src/modules/payments/refunds';
import type { Project } from '../src/modules/projects/entities/project.entity';
import type { Role } from '../src/modules/roles/entities/role.entity';
import { StripeGateway } from '../src/modules/stripe/stripe.gateway';
import { User } from '../src/modules/users/entities/user.entity';
import { FakeStripe } from './fake-stripe';
import {
  accessTokenFor,
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  uniq,
} from './fixtures';
import { sessionObject, signed, stripeEvent, testWebhookSecret } from './stripe-events';

const SECRET = testWebhookSecret();

// GR-26: C09 projects, C10 earnings ledger + reconcile, manual payouts, C-E13, C11 settings.
describe('earnings, history and settings (e2e)', () => {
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
  const sendOutbox = () => app.get(EmailOutboxJob).run(500);
  const mails = (to: string, template: string) =>
    outbox.filter((m) => m.to === to && m.template === template);
  const emailOf = async (creator: Creator) =>
    (await db.getRepository(User).findOneByOrFail({ id: creator.userId })).email;

  function deliver(event: object) {
    const { payload, header } = signed(event, SECRET);
    return request(server())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', header)
      .send(payload)
      .expect(200);
  }

  /** A fan checks out and Stripe confirms the payment, like in production. */
  async function paidOrder(role: Role) {
    const participant = await makeCompleteParticipant(db, role, `${uniq('fan')}@test.local`);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, participant.id, 3600);
    const res = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .expect(200);
    const pi = uniq('pi_');
    stripe.charge(pi, role.priceCents);
    await deliver(
      stripeEvent(
        'checkout.session.completed',
        sessionObject(res.body.orderId, { payment_intent: pi }),
      ),
    );
    const order = await db.getRepository(Order).findOneByOrFail({ id: res.body.orderId });
    expect(order.paymentStatus).toBe(PaymentStatus.Paid);
    return { order, pi, email: participant.email! };
  }

  /** One paid, one refunded and one disputed order on a $25 role. */
  async function ledgerProject() {
    const creator = await makeCreator(db);
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
      title: `Heist ${uniq()}`,
    });
    const role = await makeRole(db, project.id, {
      name: 'Getaway Driver',
      priceCents: 2500,
      totalSpots: 5,
    });
    const a = await paidOrder(role);
    const b = await paidOrder(role);
    const c = await paidOrder(role);

    // B is refunded: the job asks Stripe, then charge.refunded confirms it.
    await db.transaction((em) => requestRefund(em, b.order.id, RefundReason.ProjectCancelled));
    await app.get(RefundsService).processDue({ orderIds: [b.order.id] });
    const beforeWebhook = await reconcileProject(db.manager, app.get(StripeGateway), project.id);
    expect(beforeWebhook.differences).toEqual([
      { orderId: b.order.id, field: 'refunded', db: 0, stripe: 2500 },
    ]);
    await deliver(
      stripeEvent('charge.refunded', {
        id: `ch_for_${b.pi}`,
        object: 'charge',
        payment_intent: b.pi,
        amount_refunded: 2500,
      }),
    );

    // C is disputed.
    stripe.dispute(c.pi);
    await deliver(
      stripeEvent('charge.dispute.created', {
        id: uniq('dp_'),
        object: 'dispute',
        payment_intent: c.pi,
        amount: 2500,
      }),
    );
    return { creator, auth, project, role, a, b, c };
  }

  describe('C10 earnings and the reconcile script', () => {
    it('reconciles with Stripe: zero differences on test data, and catches a wrong fee', async () => {
      const s = await ledgerProject();
      const report = await reconcileProject(db.manager, app.get(StripeGateway), s.project.id);
      expect(report.orders).toBe(3);
      expect(report.differences).toEqual([]);
      expect(report.db).toEqual(report.stripe);
      expect(report.db).toEqual([
        {
          currency: 'usd',
          orders: 3,
          chargedCents: 7500,
          refundedCents: 2500,
          feeCents: 264,
          disputedOrders: 1,
        },
      ]);
      expect(formatReport(report)).toContain('0 differences');

      await db.getRepository(Order).update(s.a.order.id, { stripeFeeCents: 0 });
      const off = await reconcileProject(db.manager, app.get(StripeGateway), s.project.id);
      expect(off.differences).toEqual([{ orderId: s.a.order.id, field: 'fee', db: 0, stripe: 88 }]);
      expect(formatReport(off)).toContain('1 difference(s)');
    });

    it('reports a payment Stripe does not know and one the DB thinks is unpaid', async () => {
      const s = await ledgerProject();
      await db
        .getRepository(Order)
        .update(s.a.order.id, { stripePaymentIntentId: uniq('pi_unknown_') });
      await db.getRepository(Order).update(s.b.order.id, { paymentStatus: PaymentStatus.Expired });
      const report = await reconcileProject(db.manager, app.get(StripeGateway), s.project.id);
      expect(report.differences.map((d) => [d.orderId, d.field, d.db, d.stripe])).toEqual([
        [
          s.a.order.id,
          'charge',
          'payment intent',
          expect.stringContaining('No such payment_intent'),
        ],
        [s.b.order.id, 'amount', 0, 2500],
      ]);
    });

    it('totals per project and overall: net = gross − commission − fees − refunds − disputes', async () => {
      const s = await ledgerProject();
      const res = await request(server())
        .get('/api/creators/me/earnings')
        .set('Authorization', s.auth)
        .expect(200);
      const totals = {
        currency: 'usd',
        orders: 3,
        grossCents: 7500,
        commissionCents: 250,
        feeCents: 88,
        refundCents: 2500,
        disputeCents: 2500,
        netCents: 2162,
        pendingCents: 2162,
        eligibleCents: 0,
        paidCents: 0,
        heldCents: 0,
        feesPending: 0,
      };
      expect(res.body.totals).toEqual([totals]);
      expect(res.body.projects).toEqual([
        {
          projectId: s.project.id,
          title: s.project.title,
          status: 'casting_open',
          totals: [totals],
        },
      ]);
      expect(res.body.payoutMode).toBe('manual');
      const t = res.body.totals[0];
      expect(t.grossCents - t.commissionCents - t.feeCents - t.refundCents - t.disputeCents).toBe(
        t.netCents,
      );
    });

    it('per-order table without fan names or emails; only the creator’s own orders', async () => {
      const s = await ledgerProject();
      const res = await request(server())
        .get('/api/creators/me/earnings/orders')
        .query({ projectId: s.project.id, limit: 2 })
        .set('Authorization', s.auth)
        .expect(200);
      expect(res.body.total).toBe(3);
      expect(res.body.items).toHaveLength(2);
      const all = await request(server())
        .get('/api/creators/me/earnings/orders')
        .set('Authorization', s.auth)
        .expect(200);
      const byId = new Map(all.body.items.map((i: { orderId: string }) => [i.orderId, i] as const));
      expect(byId.get(s.a.order.id)).toMatchObject({
        roleName: 'Getaway Driver',
        spotNumber: expect.any(Number),
        grossCents: 2500,
        commissionCents: 250,
        feeCents: 88,
        netCents: 2162,
        state: 'earning',
        payout: 'pending',
      });
      expect(byId.get(s.b.order.id)).toMatchObject({
        state: 'refunded',
        netCents: 0,
        payout: null,
      });
      expect(byId.get(s.c.order.id)).toMatchObject({
        state: 'disputed',
        disputeCents: 2500,
        netCents: 0,
      });
      const body = JSON.stringify(all.body);
      for (const fan of [s.a, s.b, s.c]) {
        expect(body).not.toContain(fan.email);
        expect(body).not.toContain(fan.pi);
      }
      expect(Object.keys(all.body.items[0])).not.toContain('buyerName');

      const other = await makeCreator(db);
      const otherAuth = `Bearer ${await accessTokenFor(app, other)}`;
      const none = await request(server())
        .get('/api/creators/me/earnings/orders')
        .query({ projectId: s.project.id })
        .set('Authorization', otherAuth)
        .expect(200);
      expect(none.body).toEqual({ items: [], total: 0 });
      await request(server())
        .get('/api/creators/me/earnings/orders')
        .query({ limit: 500 })
        .set('Authorization', s.auth)
        .expect(400);
      await request(server()).get('/api/creators/me/earnings').expect(401);
    });
  });

  describe('manual payouts and C-E13', () => {
    it('records a payout of eligible orders only, marks it paid, and emails a daily digest once', async () => {
      const s = await ledgerProject();
      const d = await paidOrder(s.role);
      const creatorEmail = await emailOf(s.creator);
      const payouts = app.get(PayoutsService);
      const admin = await db.getRepository(User).save({
        email: `${uniq('admin')}@test.local`,
        passwordHash: '!test',
      });

      // Pending orders can't be paid out yet.
      await expect(
        payouts.record({
          adminUserId: admin.id,
          creatorId: s.creator.id,
          orderIds: [s.a.order.id],
        }),
      ).rejects.toMatchObject({ response: { error: 'order_not_eligible' } });

      await db
        .getRepository(Order)
        .update([s.a.order.id, d.order.id, s.b.order.id], { payoutStatus: PayoutStatus.Eligible });
      // A refunded order never earns, even if marked eligible.
      await expect(
        payouts.record({
          adminUserId: admin.id,
          creatorId: s.creator.id,
          orderIds: [s.b.order.id],
        }),
      ).rejects.toMatchObject({ response: { error: 'order_not_eligible' } });
      // Not this creator's order.
      const other = await makeCreator(db);
      await expect(
        payouts.record({ adminUserId: admin.id, creatorId: other.id, orderIds: [s.a.order.id] }),
      ).rejects.toMatchObject({ response: { error: 'order_not_found' } });

      // C-E13: one digest for the newly eligible orders; a rerun sends nothing.
      const job = app.get(EarningsNoticeJob);
      expect((await job.run()).creators).toBeGreaterThanOrEqual(1);
      await job.run();
      expect(mails(creatorEmail, 'C-E13')).toHaveLength(1);
      // A and D only: the refunded order never counts, even if marked eligible.
      expect(mails(creatorEmail, 'C-E13')[0].text).toContain('43.24');
      expect(mails(creatorEmail, 'C-E13')[0].text).toContain('/studio/earnings');

      const payout = await payouts.record({
        adminUserId: admin.id,
        creatorId: s.creator.id,
        orderIds: [s.a.order.id, d.order.id],
        stripeTransferId: uniq('tr_'),
      });
      expect(payout).toMatchObject({ amountCents: 2 * 2162, status: PayoutRecordStatus.Pending });
      await expect(
        payouts.record({ adminUserId: admin.id, creatorId: s.creator.id, orderIds: [d.order.id] }),
      ).rejects.toMatchObject({ response: { error: 'order_already_in_payout' } });

      const paid = await payouts.markPaid(payout.id);
      expect(paid.status).toBe(PayoutRecordStatus.Paid);
      expect(await payouts.markPaid(payout.id)).toMatchObject({ status: 'paid' });

      const res = await request(server())
        .get('/api/creators/me/earnings')
        .set('Authorization', s.auth)
        .expect(200);
      expect(res.body.totals[0]).toMatchObject({
        paidCents: 4324,
        pendingCents: 0,
        netCents: 4324,
      });
      expect(res.body.payouts).toEqual([
        expect.objectContaining({ id: payout.id, amountCents: 4324, status: 'paid', orders: 2 }),
      ]);

      // The paid state is a new notice, sent once.
      await job.run();
      await job.run();
      expect(mails(creatorEmail, 'C-E13')).toHaveLength(2);
    });
  });

  describe('C09 projects', () => {
    it('lists every project newest first; released and cancelled are read only with stats', async () => {
      const s = await ledgerProject();
      const released = await makeProject(db, s.creator.id, {
        status: ProjectStatus.Released,
        title: 'Old one',
        releasedAt: new Date(),
        releaseUrl: 'https://www.youtube.com/watch?v=abc',
      } as Partial<Project>);
      const cancelled = await makeProject(db, s.creator.id, {
        status: ProjectStatus.Cancelled,
        cancelledAt: new Date(),
      } as Partial<Project>);
      const res = await request(server())
        .get('/api/projects')
        .set('Authorization', s.auth)
        .expect(200);
      expect(res.body.map((p: { id: string }) => p.id)).toEqual([
        cancelled.id,
        released.id,
        s.project.id,
      ]);
      const [c, r, live] = res.body;
      expect(c).toMatchObject({ status: 'cancelled', readOnly: true });
      expect(r).toMatchObject({
        status: 'released',
        readOnly: true,
        releaseUrl: 'https://www.youtube.com/watch?v=abc',
      });
      expect(live).toMatchObject({
        status: 'casting_open',
        readOnly: false,
        stats: { roles: 1, totalSpots: 5, spotsSold: 1 },
      });
      expect(live.stats.earnings[0]).toMatchObject({ grossCents: 7500, netCents: 2162 });
    });
  });

  describe('C11 settings', () => {
    async function withPassword(password = 'old-password-123') {
      const creator = await makeCreator(db);
      await db
        .getRepository(User)
        .update(creator.userId, { passwordHash: await argon2.hash(password) });
      return {
        creator,
        email: await emailOf(creator),
        auth: `Bearer ${await accessTokenFor(app, creator)}`,
      };
    }

    it('changes the login email only after the new address confirms', async () => {
      const s = await withPassword();
      const taken = await emailOf(await makeCreator(db));
      const change = (body: object) =>
        request(server()).post('/api/auth/email').set('Authorization', s.auth).send(body);

      expect((await change({ newEmail: 'x@test.local', password: 'nope' })).body.error).toBe(
        'wrong_password',
      );
      expect((await change({ newEmail: s.email, password: 'old-password-123' })).status).toBe(422);
      expect((await change({ newEmail: taken, password: 'old-password-123' })).status).toBe(409);

      const newEmail = `${uniq('new')}@TEST.local`;
      const ok = await change({ newEmail, password: 'old-password-123' }).expect(200);
      expect(ok.body).toEqual({ pendingEmail: newEmail.toLowerCase() });
      // Not switched yet.
      expect(await emailOf(s.creator)).toBe(s.email);

      const mail = mails(newEmail.toLowerCase(), 'C-E01').at(-1)!;
      const token = mail.text.match(/\/auth\/email\/confirm\?token=([A-Za-z0-9_-]+)/)![1];
      const confirmed = await request(server())
        .post('/api/auth/email/confirm')
        .send({ token })
        .expect(200);
      expect(confirmed.body).toEqual({ email: newEmail.toLowerCase() });
      expect(await emailOf(s.creator)).toBe(newEmail.toLowerCase());
      expect(mails(s.email, 'C-E03')).toHaveLength(1);
      await request(server()).post('/api/auth/email/confirm').send({ token }).expect(410);
    });

    it('changes the password: C-E03 sent, other sessions end, this one continues', async () => {
      const s = await withPassword();
      await request(server())
        .post('/api/auth/password')
        .set('Authorization', s.auth)
        .send({ currentPassword: 'wrong', newPassword: 'new-password-456' })
        .expect(422);
      const res = await request(server())
        .post('/api/auth/password')
        .set('Authorization', s.auth)
        .send({ currentPassword: 'old-password-123', newPassword: 'new-password-456' })
        .expect(200);
      expect(res.headers['set-cookie']).toBeDefined();
      expect(mails(s.email, 'C-E03')).toHaveLength(1);
      // The old access token is dead (session version bumped).
      await request(server()).get('/api/auth/me').set('Authorization', s.auth).expect(401);
      await request(server())
        .post('/api/auth/login')
        .send({ email: s.email, password: 'new-password-456' })
        .expect(200);
    });

    it('blocks a deletion request while a project is live or a dispute is open, then asks support once', async () => {
      const s = await ledgerProject(); // casting open + a dispute
      const status = await request(server())
        .get('/api/creators/me/account/deletion')
        .set('Authorization', s.auth)
        .expect(200);
      expect(status.body).toEqual({
        blockers: ['active_project', 'open_disputes'],
        requestedAt: null,
      });
      const blocked = await request(server())
        .post('/api/creators/me/account/deletion')
        .set('Authorization', s.auth)
        .expect(409);
      expect(blocked.body).toMatchObject({
        error: 'deletion_blocked',
        blockers: ['active_project', 'open_disputes'],
      });

      const free = await makeCreator(db);
      const auth = `Bearer ${await accessTokenFor(app, free)}`;
      await makeProject(db, free.id, { status: ProjectStatus.Released });
      const first = await request(server())
        .post('/api/creators/me/account/deletion')
        .set('Authorization', auth)
        .expect(200);
      expect(first.body.blockers).toEqual([]);
      const again = await request(server())
        .post('/api/creators/me/account/deletion')
        .set('Authorization', auth)
        .expect(200);
      expect(again.body.requestedAt).toBe(first.body.requestedAt);
      await sendOutbox();
      const support = outbox.filter(
        (m) => m.template === 'A-DEL' && m.idempotencyKey.startsWith(`user:${free.userId}:`),
      );
      expect(support).toHaveLength(1);
    });
  });
});
