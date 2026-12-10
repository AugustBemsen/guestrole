import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { MaterialsStatus, PaymentStatus, ProjectStatus, SpotState } from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Creator } from '../src/modules/creators/creator.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Project } from '../src/modules/projects/entities/project.entity';
import { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { accessTokenFor, makeCreator, makeProject, makeRole, occupySpot } from './fixtures';

// GR-10: C07 Home variants, stats from one query, CM01 share link.
describe('creator home (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();

  async function signedIn(overrides: Partial<Creator> = {}) {
    const creator = await makeCreator(db, overrides);
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const home = () =>
      request(server()).get('/api/creators/me/home').set('Authorization', auth).expect(200);
    return { creator, auth, home };
  }
  const spotsOf = (role: Role) =>
    db.getRepository(Spot).find({ where: { roleId: role.id }, order: { spotNumber: 'ASC' } });

  async function paidParticipant(role: Role, order: Order, status: MaterialsStatus) {
    await db
      .getRepository(Participant)
      .insert({ roleId: role.id, orderId: order.id, materialsStatus: status });
  }

  it('empty: only Create project; released and cancelled projects are not shown', async () => {
    const { creator, home } = await signedIn({ stripeReady: false });
    await makeProject(db, creator.id, { status: ProjectStatus.Released, releasedAt: new Date() });
    await makeProject(db, creator.id, { status: ProjectStatus.Cancelled });
    const res = await home();
    expect(res.body).toMatchObject({
      variant: 'empty',
      actions: ['create_project'],
      stripeReady: false,
      project: null,
      share: null,
      stats: null,
    });
    expect(Date.parse(res.body.serverTime)).not.toBeNaN();
  });

  it('draft: continue, publish, delete; no share link before publish', async () => {
    const { creator, home } = await signedIn();
    const project = await makeProject(db, creator.id);
    await makeRole(db, project.id, { totalSpots: 2 });
    const res = await home();
    expect(res.body).toMatchObject({
      variant: 'draft',
      actions: ['continue_editing', 'publish', 'delete_draft'],
      stripeReady: true,
      project: { id: project.id, shortId: project.shortId, status: 'draft', title: project.title },
      share: null,
    });
    expect(res.body.stats).toMatchObject({ paidOrders: 0, grossCents: 0, outstandingMaterials: 0 });
  });

  it('casting open: stats count paid orders only and reconcile with the orders table', async () => {
    const { creator, home } = await signedIn();
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
    });
    const lead = await makeRole(db, project.id, { name: 'Lead', totalSpots: 4, priceCents: 5000 });
    const extra = await makeRole(db, project.id, {
      name: 'Extra',
      totalSpots: 2,
      priceCents: 1500,
    });
    const [l1, l2, l3, l4] = await spotsOf(lead);
    const [e1] = await spotsOf(extra);

    const paidLead = await occupySpot(db, lead, l1, SpotState.Sold);
    await occupySpot(db, lead, l2, SpotState.Reserved); // pending: not counted
    const failed = await occupySpot(db, lead, l3, SpotState.Reserved);
    await db.getRepository(Order).update(failed.id, { paymentStatus: PaymentStatus.Failed });
    await db
      .getRepository(Spot)
      .update(l3.id, { state: SpotState.Available, orderId: null, reservedUntil: null });
    const refunded = await occupySpot(db, lead, l4, SpotState.Sold);
    await db.getRepository(Order).update(refunded.id, { paymentStatus: PaymentStatus.Refunded });
    await db.getRepository(Spot).update(l4.id, { state: SpotState.Available, orderId: null });
    // A duplicate payment waiting for its refund is not income.
    await db.getRepository(Order).save({
      roleId: lead.id,
      spotId: l1.id,
      buyerName: 'Fan',
      buyerEmail: 'fan@test.local',
      roleSnapshot: {} as Order['roleSnapshot'],
      grossCents: 5000,
      commissionCents: 500,
      paymentStatus: PaymentStatus.Paid,
      needsRefund: true,
    });
    const paidExtra = await occupySpot(db, extra, e1, SpotState.Sold);

    await paidParticipant(lead, paidLead, MaterialsStatus.Submitted);
    await paidParticipant(extra, paidExtra, MaterialsStatus.ReplacementRequested);

    const res = await home();
    expect(res.body.variant).toBe('casting_open');
    expect(res.body.actions).toEqual([
      'share',
      'edit',
      'roles',
      'materials',
      'cast_update',
      'finish_casting',
      'cancel',
    ]);
    expect(res.body.stats).toEqual({
      roles: [
        { roleId: lead.id, name: 'Lead', sold: 1, totalSpots: 4 },
        { roleId: extra.id, name: 'Extra', sold: 1, totalSpots: 2 },
      ],
      paidOrders: 2,
      grossCents: 6500,
      currency: 'usd',
      outstandingMaterials: 1,
    });

    const [direct] = await db.query(
      `SELECT count(*)::int AS n, sum("gross_cents")::int AS gross FROM "orders"
        WHERE "role_id" IN ($1, $2) AND "payment_status" = 'paid' AND "needs_refund" = false`,
      [lead.id, extra.id],
    );
    expect(direct).toEqual({ n: res.body.stats.paidOrders, gross: res.body.stats.grossCents });

    expect(res.body.share).toEqual({
      path: `/${creator.slug}/${project.shortId}`,
      url: expect.stringMatching(new RegExp(`^https?://.+/${creator.slug}/${project.shortId}$`)),
      title: project.title,
      artworkUrl: expect.stringContaining('pa/projects/'),
    });
    expect(res.body.project.closesAt).toBe(project.closesAt!.toISOString());
    expect(res.body.project.releaseEstimate).toBe('2027-03');
  });

  it('sold out when no spot is left to buy; in production has its own actions', async () => {
    const { creator, home } = await signedIn();
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
    });
    const role = await makeRole(db, project.id, { totalSpots: 1 });
    const order = await occupySpot(db, role, (await spotsOf(role))[0], SpotState.Sold);
    await paidParticipant(role, order, MaterialsStatus.Incomplete);
    let res = await home();
    expect(res.body.variant).toBe('sold_out');
    expect(res.body.actions).toContain('share');
    expect(res.body.stats.outstandingMaterials).toBe(1);

    // A role deleted before any sale doesn't show; its counts are gone with it.
    const spare = await makeRole(db, project.id, { name: 'Spare', totalSpots: 3 });
    expect((await home()).body.variant).toBe('casting_open');
    await db.getRepository(Role).softDelete(spare.id);
    res = await home();
    expect(res.body.variant).toBe('sold_out');
    expect(res.body.stats.roles.map((r: { name: string }) => r.name)).not.toContain('Spare');

    await db.getRepository(Project).update(project.id, { status: ProjectStatus.InProduction });
    res = await home();
    expect(res.body.variant).toBe('in_production');
    expect(res.body.actions).toEqual(['materials', 'cast_update', 'release', 'cancel']);
    expect(res.body.share.path).toBe(`/${creator.slug}/${project.shortId}`);
  });

  it('needs a signed-in creator', async () => {
    await request(server()).get('/api/creators/me/home').expect(401);
  });
});
