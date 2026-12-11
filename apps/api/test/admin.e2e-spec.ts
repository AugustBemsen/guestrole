import 'reflect-metadata';
import '../src/common/crud.setup';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  GiftClaimStatus,
  MaterialAccessState,
  PaymentStatus,
  PayoutStatus,
  ProjectStatus,
  RefundReason,
  RefundStatus,
  SpotState,
  UserRole,
} from '@guestrole/shared';
import * as argon2 from 'argon2';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { AdminAuditLog } from '../src/modules/admin/entities/admin-audit-log.entity';
import { Creator } from '../src/modules/creators/creator.entity';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { Gift } from '../src/modules/gifts/entities/gift.entity';
import { Material } from '../src/modules/materials/entities/material.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { CastLinkService } from '../src/modules/participant-access/cast-link.service';
import { Refund } from '../src/modules/payments/entities/refund.entity';
import { Project } from '../src/modules/projects/entities/project.entity';
import type { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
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
import { sessionObject, signed, stripeEvent, testWebhookSecret } from './stripe-events';

const SECRET = testWebhookSecret();
const PASSWORD = 'admin-password-for-tests';
const REASON = 'Fan wrote to support (ticket 42)';

// GR-32: the admin console API. Hidden from everyone but admins, every action audited.
describe('admin tools (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let stripe: FakeStripe;
  let outbox: PreviewEmailProvider['outbox'];
  let adminAuth: string;
  let adminId: string;
  let adminEmail: string;

  beforeAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    process.env.GIFTS_ENABLED = 'true';
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
    adminEmail = `${uniq('admin')}@test.local`;
    const admin = await db.getRepository(User).save({
      email: adminEmail,
      passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
      emailVerifiedAt: new Date(),
      role: UserRole.Admin,
    });
    adminId = admin.id;
    const login = await request(app.getHttpServer())
      .post('/api/admin/session')
      .send({ email: adminEmail, password: PASSWORD })
      .expect(200);
    adminAuth = `Bearer ${login.body.token}`;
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
  const as = (method: 'get' | 'post', path: string, auth = adminAuth) =>
    request(server())[method](`/api/admin${path}`).set('Authorization', auth);
  const auditRows = (targetId: string, action?: string) =>
    db.getRepository(AdminAuditLog).findBy({ targetId, ...(action ? { action } : {}) });
  const castTokenIn = (text: string) => /\/cast\/([A-Za-z0-9_-]+)/.exec(text)![1];

  async function paidOrder(role: Role, opts: { grossCents?: number } = {}) {
    const email = `${uniq('fan')}@test.local`;
    const participant = await makeCompleteParticipant(db, role, email);
    const spot = await db
      .getRepository(Spot)
      .findOneByOrFail({ roleId: role.id, state: SpotState.Available });
    const order = await occupySpot(db, role, spot, SpotState.Sold);
    await db.getRepository(Order).update(order.id, {
      participantId: participant.id,
      buyerEmail: email,
      stripePaymentIntentId: uniq('pi_'),
      stripeFeeCents: 103,
      grossCents: opts.grossCents ?? role.priceCents,
      roleSnapshot: {
        roleId: role.id,
        projectId: role.projectId,
        name: role.name,
        typeLabel: null,
        description: null,
        promisedAppearance: null,
        priceCents: role.priceCents,
        currency: role.currency,
        projectTitle: 'Night Shift',
        creatorDisplayName: 'Test Creator',
        releaseEstimate: null,
      },
    });
    await db.getRepository(Participant).update(participant.id, { orderId: order.id });
    await db
      .getRepository(Material)
      .update({ participantId: participant.id }, { accessState: MaterialAccessState.Available });
    return {
      email,
      participant,
      order: await db
        .getRepository(Order)
        .createQueryBuilder('o')
        .addSelect('o.stripePaymentIntentId')
        .where('o.id = :id', { id: order.id })
        .getOneOrFail(),
    };
  }

  async function liveProject() {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
      title: `Night Shift ${uniq()}`,
    });
    const role = await makeRole(db, project.id, { priceCents: 2500, totalSpots: 4 });
    return { creator, project, role };
  }

  /** A paid, unclaimed gift through the real GR-29 checkout and webhook. */
  async function paidGift() {
    const { role } = await liveProject();
    const buyerEmail = `${uniq('buyer')}@test.local`;
    const res = await request(server())
      .post('/api/gifts/checkout')
      .send({
        checkoutKey: randomUUID(),
        roleId: role.id,
        buyerName: 'Alex Buyer',
        buyerEmail,
        recipientName: 'Sam',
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
    const g01 = outbox.find((m) => m.to === buyerEmail && m.template === 'G01')!;
    return {
      orderId: res.body.orderId as string,
      buyerEmail,
      claimToken: g01.text.match(/\/claim\/([A-Za-z0-9_-]+)/)![1],
      manageToken: g01.text.match(/\/gift\/manage\/([A-Za-z0-9_-]+)/)![1],
    };
  }

  it('answers 404 on every admin route to anyone but a signed-in admin', async () => {
    const { creator, project, role } = await liveProject();
    const { order, participant } = await paidOrder(role);
    const creatorAuth = `Bearer ${await accessTokenFor(app, creator)}`;
    // A creator-style token for the admin user: wrong audience.
    const user = await db.getRepository(User).findOneByOrFail({ id: adminId });
    const wrongAudience = `Bearer ${await app
      .get(JwtService)
      .signAsync({ sub: adminId, sv: user.sessionVersion }, { expiresIn: 900 })}`;
    const routes: ['get' | 'post', string][] = [
      ['get', '/session'],
      ['get', '/search?q=anything'],
      ['get', `/creators/${creator.id}`],
      ['get', `/projects/${project.id}`],
      ['get', `/orders/${order.id}`],
      ['get', '/audit'],
      ['post', `/orders/${order.id}/resend`],
      ['post', `/orders/${order.id}/reissue-link`],
      ['post', `/orders/${order.id}/revoke-link`],
      ['post', `/orders/${order.id}/refund`],
      ['post', `/projects/${project.id}/cancel`],
      ['post', `/creators/${creator.id}/restrict`],
      ['post', `/creators/${creator.id}/unrestrict`],
      ['post', `/creators/${creator.id}/payouts`],
      ['post', `/payouts/${randomUUID()}/paid`],
      ['post', `/creators/${creator.id}/payouts/pause`],
      ['post', `/creators/${creator.id}/payouts/resume`],
      ['post', `/orders/${order.id}/payout-hold`],
      ['post', `/payouts/${randomUUID()}/retry`],
      ['post', `/participants/${participant.id}/materials/view`],
    ];
    for (const [method, path] of routes) {
      await request(server())[method](`/api/admin${path}`).expect(404);
      await as(method, path, creatorAuth).expect(404);
      await as(method, path, wrongAudience).expect(404);
      await as(method, path, 'Bearer not-a-token').expect(404);
    }
    // Nothing happened and nothing was logged.
    expect(await auditRows(order.id)).toHaveLength(0);
    expect(await auditRows(creator.id)).toHaveLength(0);

    // An admin token does not open creator routes either.
    await request(server()).get('/api/auth/me').set('Authorization', adminAuth).expect(401);
  });

  it('signs in admins only, with a cookie scoped to the admin API; creators cannot', async () => {
    const res = await request(server())
      .post('/api/admin/session')
      .send({ email: adminEmail.toUpperCase(), password: PASSWORD })
      .expect(200);
    expect(res.body.admin).toEqual({ id: adminId, email: adminEmail });
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).join(';');
    expect(cookie).toMatch(/gr_admin=/);
    expect(cookie).toMatch(/Path=\/api\/admin/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    await request(server())
      .get('/api/admin/session')
      .set('Cookie', `gr_admin=${res.body.token}`)
      .expect(200);

    await request(server())
      .post('/api/admin/session')
      .send({ email: adminEmail, password: 'wrong-password-1' })
      .expect(401);
    // The admin cannot sign in as a creator.
    await request(server())
      .post('/api/auth/login')
      .send({ email: adminEmail, password: PASSWORD })
      .expect(401);
    // A creator cannot sign in to the console, with the same error.
    const creatorEmail = `${uniq('c')}@test.local`;
    await request(server())
      .post('/api/auth/register')
      .send({
        email: creatorEmail,
        password: PASSWORD,
        displayName: 'Real Creator',
        acceptTerms: true,
        acceptGuidelines: true,
      })
      .expect(201);
    await request(server())
      .post('/api/admin/session')
      .send({ email: creatorEmail, password: PASSWORD })
      .expect(401);
    expect(
      await db
        .getRepository(AdminAuditLog)
        .countBy({ adminUserId: adminId, action: 'admin.sign_in' }),
    ).toBeGreaterThanOrEqual(2);
  });

  it('search is exact match and every view is logged (no raw query stored)', async () => {
    const { creator, project, role } = await liveProject();
    const { order, email, participant } = await paidOrder(role);

    const byEmail = await as('get', `/search?q=${encodeURIComponent(email.toUpperCase())}`).expect(
      200,
    );
    expect(byEmail.body.orders.map((o: { id: string }) => o.id)).toEqual([order.id]);
    expect(byEmail.body.orders[0].ref).toEqual(expect.any(String));
    const bySlug = await as('get', `/search?q=${creator.slug}`).expect(200);
    expect(bySlug.body.creators.map((c: { id: string }) => c.id)).toEqual([creator.id]);
    const byShort = await as('get', `/search?q=${project.shortId}`).expect(200);
    expect(byShort.body.projects.map((p: { id: string }) => p.id)).toEqual([project.id]);
    const byPi = await as('get', `/search?q=${order.stripePaymentIntentId}`).expect(200);
    expect(byPi.body.orders.map((o: { id: string }) => o.id)).toEqual([order.id]);
    // Partial matches find nothing.
    const partial = await as('get', `/search?q=${email.slice(0, 8)}`).expect(200);
    expect(partial.body.orders).toHaveLength(0);
    const searches = await db
      .getRepository(AdminAuditLog)
      .findBy({ adminUserId: adminId, action: 'view.search' });
    expect(JSON.stringify(searches)).not.toContain(email);

    const view = await as('get', `/orders/${order.id}`).expect(200);
    expect(view.body).toMatchObject({
      id: order.id,
      buyer: { email },
      payment: {
        status: 'paid',
        grossCents: 2500,
        stripeUrl: expect.stringContaining(order.stripePaymentIntentId!),
      },
      participant: { id: participant.id, materials: expect.any(Array) },
      fulfilment: { spotState: 'sold' },
    });
    // Slots only: no file URLs without the logged View materials action.
    expect(JSON.stringify(view.body)).not.toContain('X-Amz-Signature');
    const creatorView = await as('get', `/creators/${creator.id}`).expect(200);
    const owner = await db
      .getRepository(Creator)
      .createQueryBuilder('c')
      .addSelect('c.userId')
      .where('c.id = :id', { id: creator.id })
      .getOneOrFail();
    expect(creatorView.body.email).toBe(
      (await db.getRepository(User).findOneByOrFail({ id: owner.userId })).email,
    );
    await as('get', `/projects/${project.id}`).expect(200);
    expect(await auditRows(order.id, 'view.order')).toHaveLength(1);
    expect(await auditRows(creator.id, 'view.creator')).toHaveLength(1);
    expect(await auditRows(project.id, 'view.project')).toHaveLength(1);
    await as('get', `/orders/${randomUUID()}`).expect(404);
    await as('get', '/search?q=a').expect(400);
  });

  it('every action needs a reason and writes exactly one audit row', async () => {
    const { role } = await liveProject();
    const { order } = await paidOrder(role);
    await as('post', `/orders/${order.id}/resend`).send({ kind: 'cast_link' }).expect(400);
    await as('post', `/orders/${order.id}/resend`)
      .send({ kind: 'cast_link', reason: ' ok ' })
      .expect(400);
    expect(await auditRows(order.id)).toHaveLength(0);

    await as('post', `/orders/${order.id}/resend`)
      .send({ kind: 'cast_link', reason: REASON })
      .expect(200);
    const rows = await auditRows(order.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      adminUserId: adminId,
      action: 'email.resend.cast_link',
      targetType: 'order',
      reason: REASON,
    });
    // A refused action leaves no row.
    await as('post', `/orders/${order.id}/resend`)
      .send({ kind: 'gift_links', reason: REASON })
      .expect(409);
    expect(await auditRows(order.id)).toHaveLength(1);

    const audit = await as('get', `/audit?targetId=${order.id}`).expect(200);
    expect(audit.body.entries).toHaveLength(1);
    expect(audit.body.entries[0]).toMatchObject({ adminEmail, reason: REASON });
  });

  it('reissues a cast link: the old one stops working, the new one (F04) works', async () => {
    const { role } = await liveProject();
    const { order, email, participant } = await paidOrder(role);
    const old = (await app.get(CastLinkService).issue(participant.id)).token;
    await request(server()).get(`/api/cast/${old}`).expect(200);

    await as('post', `/orders/${order.id}/reissue-link`)
      .send({ link: 'cast', reason: REASON })
      .expect(200);
    await request(server()).get(`/api/cast/${old}`).expect(401);
    await runOutbox();
    const f04 = outbox.filter((m) => m.to === email && m.template === 'F04');
    expect(f04).toHaveLength(1);
    const fresh = await request(server())
      .get(`/api/cast/${castTokenIn(f04[0].text)}`)
      .expect(200);
    expect(fresh.body.participant.id).toBe(participant.id);
    expect(await auditRows(order.id, 'link.reissue.cast')).toHaveLength(1);

    // Revoke without a replacement.
    await as('post', `/orders/${order.id}/revoke-link`)
      .send({ link: 'cast', reason: REASON })
      .expect(200);
    await request(server())
      .get(`/api/cast/${castTokenIn(f04[0].text)}`)
      .expect(401);
    expect(await auditRows(order.id)).toHaveLength(2);
  });

  it('reissues gift links: old claim and manage links die, G10 brings working ones', async () => {
    const g = await paidGift();
    await request(server()).get(`/api/claim/${g.claimToken}`).expect(200);

    await as('post', `/orders/${g.orderId}/reissue-link`)
      .send({ link: 'gift', reason: REASON })
      .expect(200);
    await request(server()).get(`/api/claim/${g.claimToken}`).expect(404);
    await request(server()).get(`/api/gifts/manage/${g.manageToken}`).expect(404);
    await runOutbox();
    const g10 = outbox.filter((m) => m.to === g.buyerEmail && m.template === 'G10');
    expect(g10).toHaveLength(1);
    expect(g10[0].idempotencyKey).toBe(`order:${g.orderId}:G10:1`);
    const claim = g10[0].text.match(/\/claim\/([A-Za-z0-9_-]+)/)![1];
    const manage = g10[0].text.match(/\/gift\/manage\/([A-Za-z0-9_-]+)/)![1];
    await request(server()).get(`/api/claim/${claim}`).expect(200);
    await request(server()).get(`/api/gifts/manage/${manage}`).expect(200);
    const rows = await auditRows(g.orderId, 'link.reissue.gift');
    expect(rows).toHaveLength(1);
    expect(rows[0].details).toEqual({ tokenVersion: 1 });

    // Two quick reissues: only the latest links are emailed.
    await as('post', `/orders/${g.orderId}/reissue-link`)
      .send({ link: 'gift', reason: REASON })
      .expect(200);
    await as('post', `/orders/${g.orderId}/reissue-link`)
      .send({ link: 'gift', reason: REASON })
      .expect(200);
    await runOutbox();
    expect(
      outbox
        .filter((m) => m.to === g.buyerEmail && m.template === 'G10')
        .map((m) => m.idempotencyKey),
    ).toEqual([`order:${g.orderId}:G10:1`, `order:${g.orderId}:G10:3`]);

    // Revoking the claim: the gift reads revoked.
    await as('post', `/orders/${g.orderId}/revoke-link`)
      .send({ link: 'gift_claim', reason: REASON })
      .expect(200);
    expect((await db.getRepository(Gift).findOneByOrFail({ orderId: g.orderId })).claimStatus).toBe(
      GiftClaimStatus.Revoked,
    );
    await as('post', `/orders/${g.orderId}/revoke-link`)
      .send({ link: 'gift_claim', reason: REASON })
      .expect(409);
  });

  it('partial refund: the fan stays in the cast; one refund per order', async () => {
    const { creator, role } = await liveProject();
    const { order } = await paidOrder(role);
    await as('post', `/orders/${order.id}/refund`)
      .send({ amountCents: 9999, reason: REASON })
      .expect(422);
    const res = await as('post', `/orders/${order.id}/refund`)
      .send({ amountCents: 500, reason: REASON })
      .expect(200);
    expect(res.body).toMatchObject({ amountCents: 500, status: RefundStatus.Requested });
    expect(stripe.refunds).toEqual([
      expect.objectContaining({ idempotencyKey: `refund:${order.id}`, amountCents: 500 }),
    ]);
    const refund = await db.getRepository(Refund).findOneByOrFail({ orderId: order.id });
    expect(refund.reason).toBe(RefundReason.Admin);

    // Stripe confirms the partial refund: still paid, refunded 500.
    const { payload, header } = signed(
      stripeEvent('charge.refunded', {
        id: uniq('ch_'),
        object: 'charge',
        payment_intent: order.stripePaymentIntentId,
        amount_refunded: 500,
      }),
      SECRET,
    );
    await request(server())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', header)
      .send(payload)
      .expect(200);
    expect(await db.getRepository(Order).findOneByOrFail({ id: order.id })).toMatchObject({
      paymentStatus: PaymentStatus.Paid,
      refundedCents: 500,
    });
    expect((await db.getRepository(Spot).findOneByOrFail({ id: order.spotId })).state).toBe(
      SpotState.Sold,
    );
    // The creator's ledger: still earning, less the refunded part.
    const creatorAuth = `Bearer ${await accessTokenFor(app, creator)}`;
    const earnings = await request(server())
      .get('/api/creators/me/earnings/orders')
      .set('Authorization', creatorAuth)
      .expect(200);
    const line = earnings.body.items.find((o: { orderId: string }) => o.orderId === order.id);
    expect(line).toMatchObject({
      state: 'earning',
      refundCents: 500,
      netCents: 2500 - 250 - 103 - 500,
    });

    await as('post', `/orders/${order.id}/refund`).send({ reason: REASON }).expect(409);
    expect(await auditRows(order.id, 'order.refund')).toHaveLength(1);
  });

  it('full refund through the refund job; cancel a project on the creator’s behalf', async () => {
    const { project, role } = await liveProject();
    const a = await paidOrder(role);
    await as('post', `/orders/${a.order.id}/refund`).send({ reason: REASON }).expect(200);
    expect(stripe.refunds).toEqual([
      expect.objectContaining({ idempotencyKey: `refund:${a.order.id}`, amountCents: 2500 }),
    ]);

    const b = await paidOrder(role);
    const res = await as('post', `/projects/${project.id}/cancel`)
      .send({ reason: REASON })
      .expect(200);
    expect(res.body).toMatchObject({ cancelled: true });
    expect((await db.getRepository(Project).findOneByOrFail({ id: project.id })).status).toBe(
      ProjectStatus.Cancelled,
    );
    expect(await db.getRepository(Refund).existsBy({ orderId: b.order.id })).toBe(true);
    expect(await auditRows(project.id, 'project.cancel')).toHaveLength(1);
    await as('post', `/projects/${project.id}/cancel`).send({ reason: REASON }).expect(409);
    expect(await auditRows(project.id, 'project.cancel')).toHaveLength(1);
  });

  it('restricting a creator ends their sessions and blocks sign-in until lifted', async () => {
    const email = `${uniq('c')}@test.local`;
    const registered = await request(server())
      .post('/api/auth/register')
      .send({
        email,
        password: PASSWORD,
        displayName: 'Restricted Creator',
        acceptTerms: true,
        acceptGuidelines: true,
      })
      .expect(201);
    const session = `Bearer ${registered.body.accessToken}`;
    const creator = await db
      .getRepository(Creator)
      .findOneByOrFail({ userId: registered.body.user.id });
    await request(server()).get('/api/auth/me').set('Authorization', session).expect(200);

    await as('post', `/creators/${creator.id}/restrict`).send({ reason: REASON }).expect(200);
    await request(server()).get('/api/auth/me').set('Authorization', session).expect(401);
    const login = await request(server())
      .post('/api/auth/login')
      .send({ email, password: PASSWORD })
      .expect(403);
    expect(login.body.error).toBe('account_restricted');

    await as('post', `/creators/${creator.id}/unrestrict`).send({ reason: REASON }).expect(200);
    await request(server()).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
    const rows = await auditRows(creator.id);
    expect(rows.map((r) => r.action).sort()).toEqual(['creator.restrict', 'creator.unrestrict']);
  });

  it('records a payout of eligible orders and marks it paid', async () => {
    const { creator, role } = await liveProject();
    const { order } = await paidOrder(role);
    await db.getRepository(Order).update(order.id, { payoutStatus: PayoutStatus.Eligible });
    const payout = await as('post', `/creators/${creator.id}/payouts`)
      .send({ orderIds: [order.id], reason: REASON })
      .expect(201);
    expect(payout.body.amountCents).toBe(2500 - 250 - 103);
    await as('post', `/payouts/${payout.body.id}/paid`)
      .send({ stripeTransferId: uniq('tr_'), reason: REASON })
      .expect(200);
    await as('post', `/payouts/${payout.body.id}/paid`)
      .send({ stripeTransferId: 'not a transfer', reason: REASON })
      .expect(400);
    expect((await auditRows(creator.id)).map((r) => r.action).sort()).toEqual([
      'payout.mark_paid',
      'payout.record',
    ]);
  });

  it('View materials: logged, short links to the current files only', async () => {
    const { role } = await liveProject();
    const { participant } = await paidOrder(role);
    const res = await as('post', `/participants/${participant.id}/materials/view`)
      .send({ reason: REASON })
      .expect(200);
    expect(res.body.files.length).toBeGreaterThan(0);
    for (const f of res.body.files) expect(f.url).toMatch(/^https?:\/\//);
    const rows = await auditRows(participant.id, 'materials.view');
    expect(rows).toHaveLength(1);
    expect(rows[0].details).toEqual({ files: res.body.files.length });
  });
});
