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
  UserRole,
} from '@guestrole/shared';
import * as argon2 from 'argon2';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { AdminAuditLog } from '../src/modules/admin/entities/admin-audit-log.entity';
import { ActionTokensService } from '../src/modules/auth/action-tokens.service';
import type { Creator } from '../src/modules/creators/creator.entity';
import { CreatorPayoutJob, PAYOUT_MAX_ATTEMPTS } from '../src/modules/earnings/creator-payout.job';
import { EarningsNoticeJob } from '../src/modules/earnings/earnings-notice.job';
import { Payout } from '../src/modules/earnings/payout.entity';
import { EmailEvent } from '../src/modules/emails/entities/email-event.entity';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { Order } from '../src/modules/orders/entities/order.entity';
import { PayoutEligibilityJob } from '../src/modules/payments/payout-eligibility.job';
import { requestRefund } from '../src/modules/payments/refunds';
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
const PASSWORD = 'admin-password-for-payout-tests';
/** $25 role: 10% commission and the fake's 88 cent Stripe fee. */
const NET = 2500 - 250 - 88;

// GR-40: automatic creator payouts after the review window. Tries to pay twice, pay the wrong people and pay money
// that is on its way back.
describe('automatic creator payouts (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let stripe: FakeStripe;
  let job: CreatorPayoutJob;
  let outbox: PreviewEmailProvider['outbox'];
  let adminAuth: string;

  beforeAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    job = app.get(CreatorPayoutJob);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
    const email = `${uniq('admin')}@test.local`;
    await db.getRepository(User).save({
      email,
      passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
      emailVerifiedAt: new Date(),
      role: UserRole.Admin,
    });
    const login = await request(app.getHttpServer())
      .post('/api/admin/session')
      .send({ email, password: PASSWORD })
      .expect(200);
    adminAuth = `Bearer ${login.body.token}`;
  });
  beforeEach(async () => {
    stripe = new FakeStripe();
    stripe.install(app.get(StripeGateway));
    // Other suites leave eligible orders behind; this suite only pays its own creators.
    await db.query(
      `UPDATE "creators" SET "payouts_paused_at" = now() WHERE "payouts_paused_at" IS NULL`,
    );
  });
  afterAll(async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    await app.close();
  });

  const server = () => app.getHttpServer();
  const admin = (path: string, body: object = {}) =>
    request(server())
      .post(`/api/admin${path}`)
      .set('Authorization', adminAuth)
      .send({ reason: 'Payout support case for the test', ...body });
  const reload = (id: string) => db.getRepository(Order).findOneByOrFail({ id });
  const payoutsOf = (creatorId: string) =>
    db.getRepository(Payout).find({ where: { creatorId }, order: { createdAt: 'ASC' } });
  const alerts = (kind: string, ref: string) =>
    db.getRepository(EmailEvent).findBy({ idempotencyKey: `alert:${kind}:${ref}` });

  function deliver(event: object) {
    const { payload, header } = signed(event, SECRET);
    return request(server())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', header)
      .send(payload)
      .expect(200);
  }

  /** A creator ready for transfers, with one live $25 role. */
  async function creatorWithRole(overrides: Partial<Creator> = {}) {
    const creator = await makeCreator(db, { stripeAccountId: uniq('acct_'), ...overrides });
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
      title: `Payout ${uniq()}`,
    });
    const role = await makeRole(db, project.id, { priceCents: 2500, totalSpots: 20 });
    return { creator, project, role };
  }

  /** A fan checks out and Stripe confirms the payment (the fee is read after the webhook). */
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
    const order = await reload(res.body.orderId);
    expect(order.paymentStatus).toBe(PaymentStatus.Paid);
    expect(order.stripeFeeCents).toBe(88);
    return { order, pi };
  }

  /** The project was released and the seven-day review has passed: the hourly job marks them eligible. */
  async function pastReview(orderIds: string[]) {
    await db.query(
      `UPDATE "orders" SET "eligible_at" = now() - interval '1 hour' WHERE "id" = ANY($1::uuid[])`,
      [orderIds],
    );
    await app.get(PayoutEligibilityJob).run();
  }

  const unpause = (creatorId: string) =>
    db.query(`UPDATE "creators" SET "payouts_paused_at" = NULL WHERE "id" = $1`, [creatorId]);

  async function readyCreator(orders = 2) {
    const ctx = await creatorWithRole();
    const paid = [];
    for (let i = 0; i < orders; i++) paid.push(await paidOrder(ctx.role));
    await pastReview(paid.map((p) => p.order.id));
    await unpause(ctx.creator.id);
    return { ...ctx, paid };
  }

  it('sends one transfer per creator for the net of every eligible order, and never twice', async () => {
    const { creator, paid } = await readyCreator(2);
    const account = (
      await db.query(`SELECT "stripe_account_id" AS a FROM "creators" WHERE "id" = $1`, [
        creator.id,
      ])
    )[0].a;

    const first = await job.run({ creatorId: creator.id });
    expect(first).toMatchObject({ created: 1, paid: 1, failed: 0, retrying: 0 });
    expect(stripe.transfers).toHaveLength(1);
    const [payout] = await payoutsOf(creator.id);
    expect(stripe.transfers[0]).toMatchObject({
      amountCents: 2 * NET,
      currency: 'usd',
      destination: account,
      transferGroup: `payout:${payout!.id}`,
      idempotencyKey: `payout:${payout!.id}`,
    });
    expect(payout).toMatchObject({
      status: PayoutRecordStatus.Paid,
      amountCents: 2 * NET,
      stripeTransferId: stripe.transfers[0]!.id,
      createdBy: null,
    });
    expect([...payout!.orderIds].sort()).toEqual(paid.map((p) => p.order.id).sort());
    for (const p of paid) expect((await reload(p.order.id)).payoutStatus).toBe(PayoutStatus.Paid);

    // Reruns, with and without the creator filter, pay nothing more.
    expect(await job.run({ creatorId: creator.id })).toMatchObject({ created: 0, paid: 0 });
    await job.run();
    expect(stripe.transfers.filter((t) => t.destination === account)).toHaveLength(1);
    expect(await payoutsOf(creator.id)).toHaveLength(1);

    // C10 shows it paid, and the next C-E13 tells the creator.
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const earnings = await request(server())
      .get('/api/creators/me/earnings')
      .set('Authorization', auth)
      .expect(200);
    expect(JSON.stringify(earnings.body)).toContain(`"paidCents":${2 * NET}`);
    await app.get(EarningsNoticeJob).run();
    await app.get(EmailOutboxJob).run(500);
    const email = (await db.getRepository(User).findOneByOrFail({ id: creator.userId })).email;
    expect(outbox.filter((m) => m.to === email && m.template === 'C-E13')).toHaveLength(1);
  });

  it('only pays orders that are past review, fully paid, fee known and not on their way back', async () => {
    const { creator, role } = await creatorWithRole();
    const good = await paidOrder(role);
    const notYet = await paidOrder(role); // review window still running
    const refunding = await paidOrder(role);
    const disputed = await paidOrder(role);
    const feeUnknown = await paidOrder(role);
    const owedBack = await paidOrder(role);
    const held = await paidOrder(role);
    await pastReview(
      [good, refunding, disputed, feeUnknown, owedBack, held].map((p) => p.order.id),
    );
    await db.query(
      `UPDATE "orders" SET "eligible_at" = now() + interval '3 days', "payout_status" = 'pending' WHERE "id" = $1`,
      [notYet.order.id],
    );
    await db.transaction((em) => requestRefund(em, refunding.order.id, RefundReason.Admin));
    await deliver(
      stripeEvent('charge.dispute.created', {
        id: uniq('dp_'),
        object: 'dispute',
        payment_intent: disputed.pi,
      }),
    );
    await db.query(`UPDATE "orders" SET "stripe_fee_cents" = NULL WHERE "id" = $1`, [
      feeUnknown.order.id,
    ]);
    await db.query(`UPDATE "orders" SET "needs_refund" = true WHERE "id" = $1`, [
      owedBack.order.id,
    ]);
    await db.query(`UPDATE "orders" SET "payout_status" = 'held' WHERE "id" = $1`, [held.order.id]);
    await unpause(creator.id);

    await job.run({ creatorId: creator.id });
    const [payout] = await payoutsOf(creator.id);
    expect(payout!.orderIds).toEqual([good.order.id]);
    expect(stripe.transfers).toHaveLength(1);
    expect(stripe.transfers[0]!.amountCents).toBe(NET);
    for (const p of [notYet, refunding, disputed, feeUnknown, owedBack, held]) {
      expect((await reload(p.order.id)).payoutStatus).not.toBe(PayoutStatus.Paid);
    }
  });

  it('takes a partial admin refund out of the payout, and holds a creator whose refunds exceed earnings', async () => {
    const { creator, paid } = await readyCreator(2);
    // Support gave one fan $5 back; the fan keeps the spot.
    await db.transaction((em) => requestRefund(em, paid[0]!.order.id, RefundReason.Admin, 500));
    await job.run({ creatorId: creator.id });
    expect(stripe.transfers[0]!.amountCents).toBe(2 * NET - 500);

    // A creator whose partial refunds wipe out the net gets nothing and an admin is told.
    const other = await readyCreator(1);
    await db.transaction((em) =>
      requestRefund(em, other.paid[0]!.order.id, RefundReason.Admin, 2400),
    );
    expect(await job.run({ creatorId: other.creator.id })).toMatchObject({ created: 0 });
    expect(stripe.transfers).toHaveLength(1);
    expect(await alerts('payout_failed', `creator ${other.creator.id} usd`)).toHaveLength(1);
  });

  it('skips restricted, paused and not-ready creators until that changes', async () => {
    const restricted = await readyCreator(1);
    const paused = await readyCreator(1);
    const notReady = await readyCreator(1);
    const noAccount = await readyCreator(1);
    await db.query(`UPDATE "creators" SET "restricted_at" = now() WHERE "id" = $1`, [
      restricted.creator.id,
    ]);
    await admin(`/creators/${paused.creator.id}/payouts/pause`).expect(200, {
      payoutsPaused: true,
    });
    await db.query(`UPDATE "creators" SET "stripe_ready" = false WHERE "id" = $1`, [
      notReady.creator.id,
    ]);
    await db.query(`UPDATE "creators" SET "stripe_account_id" = NULL WHERE "id" = $1`, [
      noAccount.creator.id,
    ]);
    for (const c of [restricted, paused, notReady, noAccount]) {
      expect(await job.run({ creatorId: c.creator.id })).toMatchObject({ created: 0 });
    }
    expect(stripe.transfers).toHaveLength(0);
    // Pausing twice is fine and logs once; resuming pays on the next run.
    await admin(`/creators/${paused.creator.id}/payouts/pause`).expect(200);
    expect(
      await db
        .getRepository(AdminAuditLog)
        .findBy({ targetId: paused.creator.id, action: 'creator.payouts_pause' }),
    ).toHaveLength(1);
    await admin(`/creators/${paused.creator.id}/payouts/resume`).expect(200, {
      payoutsPaused: false,
    });
    expect(await job.run({ creatorId: paused.creator.id })).toMatchObject({ paid: 1 });
    expect(stripe.transfers).toHaveLength(1);
  });

  it('makes one transfer when several runners race', async () => {
    const { creator } = await readyCreator(3);
    stripe.transferDelayMs = 50;
    await Promise.all([
      job.run({ creatorId: creator.id }),
      job.run({ creatorId: creator.id }),
      job.run(),
      job.run({ creatorId: creator.id }),
    ]);
    // Leftovers from the other runners finish on the next run.
    await job.run({ creatorId: creator.id });
    expect(stripe.transfers).toHaveLength(1);
    expect(stripe.transfers[0]!.amountCents).toBe(3 * NET);
    const payouts = await payoutsOf(creator.id);
    expect(payouts).toHaveLength(1);
    expect(payouts[0]!.status).toBe(PayoutRecordStatus.Paid);
  });

  it('finds a transfer whose response was lost instead of sending it again, even after the key expired', async () => {
    const { creator, paid } = await readyCreator(1);
    stripe.loseTransferResponses = 1;
    expect(await job.run({ creatorId: creator.id })).toMatchObject({ created: 1, retrying: 1 });
    const [pending] = await payoutsOf(creator.id);
    expect(pending).toMatchObject({ status: PayoutRecordStatus.Pending, attempts: 1 });
    expect((await reload(paid[0]!.order.id)).payoutStatus).toBe(PayoutStatus.Eligible);

    // While it is unsettled the order can't be refunded or held, and can't go in a manual payout.
    await admin(`/orders/${paid[0]!.order.id}/refund`).expect(409);
    await admin(`/orders/${paid[0]!.order.id}/payout-hold`, { held: true }).expect(409);
    await admin(`/creators/${creator.id}/payouts`, { orderIds: [paid[0]!.order.id] }).expect(409);

    stripe.transferKeys.clear(); // Stripe forgot the idempotency key (24 hours later).
    expect(await job.run({ creatorId: creator.id })).toMatchObject({ created: 0, paid: 1 });
    expect(stripe.transfers).toHaveLength(1);
    const [settled] = await payoutsOf(creator.id);
    expect(settled).toMatchObject({
      status: PayoutRecordStatus.Paid,
      stripeTransferId: stripe.transfers[0]!.id,
    });
    expect((await reload(paid[0]!.order.id)).payoutStatus).toBe(PayoutStatus.Paid);
  });

  it('fails a refused transfer, holds its orders and alerts; an admin retries it', async () => {
    const { creator, paid } = await readyCreator(2);
    stripe.rejectTransfers = {
      type: 'StripeInvalidRequestError',
      code: 'account_invalid',
      message: 'The destination account is not valid.',
    };
    expect(await job.run({ creatorId: creator.id })).toMatchObject({ created: 1, failed: 1 });
    const [failed] = await payoutsOf(creator.id);
    expect(failed).toMatchObject({
      status: PayoutRecordStatus.Failed,
      lastError: 'The destination account is not valid.',
    });
    for (const p of paid) expect((await reload(p.order.id)).payoutStatus).toBe(PayoutStatus.Held);
    expect(await alerts('payout_failed', `payout ${failed!.id}`)).toHaveLength(1);

    // Held orders stay out of later runs.
    stripe.rejectTransfers = null;
    expect(await job.run({ creatorId: creator.id })).toMatchObject({ created: 0 });
    expect(stripe.transfers).toHaveLength(0);

    // Retry: only a failed payout, and it pays at once.
    const res = await admin(`/payouts/${failed!.id}/retry`).expect(200);
    expect(res.body).toMatchObject({ retried: true, created: 1, paid: 1 });
    expect(stripe.transfers).toHaveLength(1);
    expect(stripe.transfers[0]!.amountCents).toBe(2 * NET);
    for (const p of paid) expect((await reload(p.order.id)).payoutStatus).toBe(PayoutStatus.Paid);
    await admin(`/payouts/${failed!.id}/retry`).expect(409);
    const payouts = await payoutsOf(creator.id);
    await admin(`/payouts/${payouts[1]!.id}/retry`).expect(409);
    expect(
      await db
        .getRepository(AdminAuditLog)
        .findBy({ targetId: creator.id, action: 'payout.retry' }),
    ).toHaveLength(1);
  });

  it(`gives up after ${PAYOUT_MAX_ATTEMPTS} network failures, and retries a short balance`, async () => {
    const { creator, paid } = await readyCreator(1);
    stripe.rejectTransfers = {
      type: 'StripeInvalidRequestError',
      code: 'balance_insufficient',
      message: 'Insufficient funds in Stripe account.',
    };
    expect(await job.run({ creatorId: creator.id })).toMatchObject({ retrying: 1 });
    stripe.rejectTransfers = null;
    stripe.failTransfers = 100;
    for (let i = 2; i < PAYOUT_MAX_ATTEMPTS; i++) {
      expect(await job.run({ creatorId: creator.id })).toMatchObject({ retrying: 1 });
    }
    expect(await job.run({ creatorId: creator.id })).toMatchObject({ failed: 1 });
    const [payout] = await payoutsOf(creator.id);
    expect(payout).toMatchObject({
      status: PayoutRecordStatus.Failed,
      attempts: PAYOUT_MAX_ATTEMPTS,
    });
    expect((await reload(paid[0]!.order.id)).payoutStatus).toBe(PayoutStatus.Held);
    expect(stripe.transfers).toHaveLength(0);
  });

  it('lets an admin hold one order out of payouts and release it', async () => {
    const { creator, paid } = await readyCreator(2);
    const [kept, complaint] = paid;
    await admin(`/orders/${complaint!.order.id}/payout-hold`, { held: true }).expect(200, {
      payoutStatus: PayoutStatus.Held,
    });
    // Strict boolean: a string is not true.
    await admin(`/orders/${complaint!.order.id}/payout-hold`, { held: 'false' }).expect(400);
    await job.run({ creatorId: creator.id });
    expect(stripe.transfers[0]!.amountCents).toBe(NET);
    await admin(`/orders/${kept!.order.id}/payout-hold`, { held: true }).expect(409);

    await admin(`/orders/${complaint!.order.id}/payout-hold`, { held: false }).expect(200, {
      payoutStatus: PayoutStatus.Eligible,
    });
    await job.run({ creatorId: creator.id });
    expect(stripe.transfers).toHaveLength(2);
    expect((await reload(complaint!.order.id)).payoutStatus).toBe(PayoutStatus.Paid);

    // Released before the review ends: back to pending, not straight to eligible.
    const early = await creatorWithRole();
    const order = (await paidOrder(early.role)).order;
    await admin(`/orders/${order.id}/payout-hold`, { held: true }).expect(200);
    await admin(`/orders/${order.id}/payout-hold`, { held: false }).expect(200, {
      payoutStatus: PayoutStatus.Pending,
    });
  });

  it('alerts when money the creator already has is refunded, disputed or the transfer reversed', async () => {
    const { creator, paid } = await readyCreator(2);
    await job.run({ creatorId: creator.id });
    const [payout] = await payoutsOf(creator.id);

    await admin(`/orders/${paid[0]!.order.id}/refund`).expect(200);
    expect(await alerts('refund_after_payout', `order ${paid[0]!.order.id}`)).toHaveLength(1);

    await deliver(
      stripeEvent('charge.dispute.created', {
        id: uniq('dp_'),
        object: 'dispute',
        payment_intent: paid[1]!.pi,
      }),
    );
    expect(await alerts('dispute_after_payout', `order ${paid[1]!.order.id}`)).toHaveLength(1);

    await deliver(
      stripeEvent('transfer.reversed', {
        id: payout!.stripeTransferId,
        object: 'transfer',
        amount: payout!.amountCents,
        amount_reversed: payout!.amountCents,
        currency: 'usd',
      }),
    );
    expect(await alerts('transfer_reversed', `payout ${payout!.id}`)).toHaveLength(1);
    // A reversal of a transfer that is not ours is ignored.
    await deliver(
      stripeEvent('transfer.reversed', {
        id: uniq('tr_'),
        object: 'transfer',
        amount: 100,
        amount_reversed: 100,
        currency: 'usd',
      }),
    );
  });

  it('pays each currency separately', async () => {
    const { creator, paid } = await readyCreator(3);
    await db.query(`UPDATE "orders" SET "currency" = 'eur' WHERE "id" = $1`, [paid[2]!.order.id]);
    await job.run({ creatorId: creator.id });
    const sums = stripe.transfers.map((t) => `${t.currency}:${t.amountCents}`).sort();
    expect(sums).toEqual([`eur:${NET}`, `usd:${2 * NET}`]);
  });

  it('answers 404 for payout admin routes to anyone but an admin', async () => {
    const { creator, paid } = await readyCreator(1);
    const creatorAuth = `Bearer ${await accessTokenFor(app, creator)}`;
    for (const path of [
      `/creators/${creator.id}/payouts/pause`,
      `/creators/${creator.id}/payouts/resume`,
      `/orders/${paid[0]!.order.id}/payout-hold`,
      `/payouts/${creator.id}/retry`,
    ]) {
      await request(server()).post(`/api/admin${path}`).send({ held: true }).expect(404);
      await request(server())
        .post(`/api/admin${path}`)
        .set('Authorization', creatorAuth)
        .send({ held: true, reason: 'Trying to get paid early' })
        .expect(404);
    }
    await admin(`/payouts/${creator.id}/retry`).expect(404);
    await admin(`/creators/${paid[0]!.order.id}/payouts/pause`).expect(404);
  });
});
