import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  ActionTokenPurpose,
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
import { ActionTokensService } from '../src/modules/auth/action-tokens.service';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import { EmailProvider } from '../src/modules/emails/email.provider';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { DomainEvent } from '../src/modules/events/entities/domain-event.entity';
import { Gift } from '../src/modules/gifts/entities/gift.entity';
import { JobHeartbeat } from '../src/modules/ops/job-heartbeat.entity';
import { HeartbeatService } from '../src/modules/ops/heartbeat.service';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { fulfilPaidOrder } from '../src/modules/payments/fulfilment';
import { Project } from '../src/modules/projects/entities/project.entity';
import { ProjectDeadlineJob } from '../src/modules/projects/project-deadline.job';
import { Role } from '../src/modules/roles/entities/role.entity';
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
} from './fixtures';

// GR-23: finish casting by the creator or at the deadline, pending checkouts, emails, job heartbeat.
describe('finish casting (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let stripe: FakeStripe;
  let outbox: PreviewEmailProvider['outbox'];

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
  });
  beforeEach(() => {
    stripe = new FakeStripe();
    stripe.install(app.get(StripeGateway));
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();
  const spotsOf = (role: Role) =>
    db.getRepository(Spot).find({ where: { roleId: role.id }, order: { spotNumber: 'ASC' } });

  /** A live project with: 2 paid fans (one with incomplete materials), a fan on Stripe, an unclaimed and a claimed gift. */
  async function liveProject() {
    const creator = await makeCreator(db);
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
    });
    const role = await makeRole(db, project.id, { totalSpots: 6, priceCents: 2000 });
    const spots = await spotsOf(role);

    const paid = async (i: number, materials: MaterialsStatus = MaterialsStatus.Submitted) => {
      const participant = await makeCompleteParticipant(db, role);
      const order = await occupySpot(db, role, spots[i], SpotState.Sold);
      await db.getRepository(Order).update(order.id, {
        participantId: participant.id,
        buyerEmail: participant.email!,
      });
      await db
        .getRepository(Participant)
        .update(participant.id, { orderId: order.id, materialsStatus: materials });
      return { participant, order };
    };
    const fanA = await paid(0);
    const fanB = await paid(1, MaterialsStatus.ReplacementRequested);

    // A fan on Stripe right now.
    const onStripe = await makeCompleteParticipant(db, role);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, onStripe.id, 3600);
    const checkout = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .expect(200);

    // Gifts: one not claimed (no cast member yet), one claimed by its recipient.
    const unclaimed = await occupySpot(db, role, spots[3], SpotState.Sold);
    await db
      .getRepository(Order)
      .update(unclaimed.id, { isGift: true, buyerEmail: 'gift-buyer@test.local' });
    await db
      .getRepository(Gift)
      .insert({ orderId: unclaimed.id, claimStatus: GiftClaimStatus.Unclaimed });
    const claimed = await paid(4);
    await db
      .getRepository(Order)
      .update(claimed.order.id, { isGift: true, buyerEmail: 'gift-buyer2@test.local' });
    await db
      .getRepository(Gift)
      .insert({ orderId: claimed.order.id, claimStatus: GiftClaimStatus.Claimed });

    const paidOrderIds = [fanA.order.id, fanB.order.id, claimed.order.id, unclaimed.id];
    return {
      creator,
      auth,
      project,
      role,
      fanA,
      fanB,
      onStripe,
      checkout: checkout.body,
      claimed,
      unclaimed,
      paidOrderIds,
    };
  }

  it('CM03 preview: sold, pending checkouts, unclaimed gifts, incomplete materials', async () => {
    const { auth, project } = await liveProject();
    const res = await request(server())
      .get(`/api/projects/${project.id}/finish-casting`)
      .set('Authorization', auth)
      .expect(200);
    expect(res.body).toEqual({
      status: 'casting_open',
      closesAt: project.closesAt!.toISOString(),
      spotsSold: 4,
      totalSpots: 6,
      pendingCheckouts: 1,
      unclaimedGifts: 1,
      incompleteMaterials: 1,
    });
  });

  it('finishes casting: pending checkout released and its session expired, emails once', async () => {
    const live = await liveProject();
    const { auth, project, role } = live;
    const pending = await db.getRepository(Order).findOneByOrFail({ id: live.checkout.orderId });
    const session = await db
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect('o.stripeCheckoutSessionId')
      .where('o.id = :id', { id: pending.id })
      .getOneOrFail();

    const res = await request(server())
      .post(`/api/projects/${project.id}/finish-casting`)
      .set('Authorization', auth)
      .expect(200);
    expect(res.body.status).toBe('in_production');
    expect(res.body.closedAt).toBeTruthy();

    expect((await db.getRepository(Order).findOneByOrFail({ id: pending.id })).paymentStatus).toBe(
      PaymentStatus.Expired,
    );
    expect((await db.getRepository(Spot).findOneByOrFail({ id: pending.spotId })).state).toBe(
      SpotState.Available,
    );
    expect(stripe.expired).toContain(session.stripeCheckoutSessionId);

    // Again (double click, or the job right after): no change, no second event.
    await request(server())
      .post(`/api/projects/${project.id}/finish-casting`)
      .set('Authorization', auth)
      .expect(200);
    const events = await db
      .getRepository(DomainEvent)
      .findBy({ aggregateId: project.id, type: 'project.casting_finished' });
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({ trigger: 'creator', releasedCheckouts: 1 });

    await app.get(EmailOutboxJob).run(500);
    await app.get(EmailOutboxJob).run(500);
    const ce08 = outbox.filter((m) => m.idempotencyKey === `project:${project.id}:C-E08:closed`);
    expect(ce08).toHaveLength(1);
    expect(ce08[0].template).toBe('C-E08');
    const creatorUser = await db.getRepository(User).findOneByOrFail({ id: live.creator.userId! });
    expect(ce08[0].to).toBe(creatorUser.email);
    expect(ce08[0].text).toMatch(/4 of 6 spots/);
    expect(ce08[0].text).toMatch(/1 cast member still owe materials/);
    expect(ce08[0].text).toMatch(/1 gift is not claimed yet/);
    // P04: both paid fans and the claimed gift's recipient; not the unclaimed gift or the fan who never paid.
    const p04Mails = outbox.filter(
      (m) =>
        m.template === 'P04' &&
        live.paidOrderIds.some((id) => m.idempotencyKey === `order:${id}:P04`),
    );
    const p04 = p04Mails.map((m) => m.to).sort();
    expect(p04).toEqual(
      [
        live.fanA.participant.email,
        live.fanB.participant.email,
        live.claimed.participant.email,
      ].sort(),
    );
    expect(p04).not.toContain(live.onStripe.email);
    expect(p04).not.toContain('gift-buyer@test.local');
    expect(p04).not.toContain('gift-buyer2@test.local');
    for (const m of p04Mails) expect(m.text).toMatch(/\/cast\//);

    // A payment that completes after the close is refunded, never sold (GR-15 late path).
    const late = await db.transaction((em) =>
      fulfilPaidOrder(em, pending.id, `pi_late_${pending.id}`),
    );
    expect(late.kind).toBe('late');
    expect(await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Sold })).toBe(
      4,
    );
  });

  it('creator and deadline job at the same time: one transition, one set of emails', async () => {
    for (let round = 0; round < 3; round++) {
      const { auth, project } = await liveProject();
      await db.getRepository(Project).update(project.id, { closesAt: new Date(Date.now() - 1000) });
      const [manual] = await Promise.all([
        request(server())
          .post(`/api/projects/${project.id}/finish-casting`)
          .set('Authorization', auth),
        app.get(ProjectDeadlineJob).run(),
      ]);
      expect(manual.status).toBe(200);
      const events = await db
        .getRepository(DomainEvent)
        .findBy({ aggregateId: project.id, type: 'project.casting_finished' });
      expect(events).toHaveLength(1);
      await app.get(EmailOutboxJob).run(500);
      expect(
        outbox.filter((m) => m.idempotencyKey === `project:${project.id}:C-E08:closed`),
      ).toHaveLength(1);
    }
  });

  it('checkout refuses after the deadline even before the job runs, and drops an open session', async () => {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
    });
    const role = await makeRole(db, project.id, { totalSpots: 2 });
    const fan = await makeCompleteParticipant(db, role);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, fan.id, 3600);
    const first = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .expect(200);

    await db.getRepository(Project).update(project.id, { closesAt: new Date(Date.now() - 1000) });
    // Returning to Pay with the session still open on Stripe: refused, spot freed, session expired.
    const again = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .expect(409);
    expect(again.body.error).toBe('project_closed');
    const order = await db.getRepository(Order).findOneByOrFail({ id: first.body.orderId });
    expect(order.paymentStatus).toBe(PaymentStatus.Expired);
    expect((await db.getRepository(Spot).findOneByOrFail({ id: order.spotId })).state).toBe(
      SpotState.Available,
    );
    expect(stripe.expired).toHaveLength(1);
    expect((await db.getRepository(Project).findOneByOrFail({ id: project.id })).status).toBe(
      ProjectStatus.CastingOpen, // the job has not run; checkout still refused
    );
  });

  it('only the owner, and only a live project', async () => {
    const creator = await makeCreator(db);
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const draft = await makeProject(db, creator.id);
    const res = await request(server())
      .post(`/api/projects/${draft.id}/finish-casting`)
      .set('Authorization', auth)
      .expect(409);
    expect(res.body.error).toBe('project_not_live');

    const other = await liveProject();
    await request(server())
      .post(`/api/projects/${other.project.id}/finish-casting`)
      .set('Authorization', auth)
      .expect(404);
    await request(server())
      .get(`/api/projects/${other.project.id}/finish-casting`)
      .set('Authorization', auth)
      .expect(404);

    await db.getRepository(Project).update(draft.id, { status: ProjectStatus.Released });
    const released = await request(server())
      .post(`/api/projects/${draft.id}/finish-casting`)
      .set('Authorization', auth)
      .expect(409);
    expect(released.body.error).toBe('InvalidTransition');
  });

  it('records a heartbeat per run and reports a stale job with 503', async () => {
    const heartbeats = app.get(HeartbeatService);
    await heartbeats.track('project-deadlines', () => app.get(ProjectDeadlineJob).run());
    const row = await db.getRepository(JobHeartbeat).findOneByOrFail({ job: 'project-deadlines' });
    expect(row.lastOkAt).toBeInstanceOf(Date);
    expect(row.lastError).toBeNull();

    await expect(
      heartbeats.track('project-deadlines', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(
      (await db.getRepository(JobHeartbeat).findOneByOrFail({ job: 'project-deadlines' }))
        .lastError,
    ).toBe('boom');

    // Jobs are off in tests: the endpoint says so and stays green.
    expect((await request(server()).get('/api/health/jobs').expect(200)).body).toEqual({
      enabled: false,
      jobs: [],
    });

    const previous = process.env.JOBS_ENABLED;
    process.env.JOBS_ENABLED = 'true';
    try {
      await db.getRepository(JobHeartbeat).update('project-deadlines', {
        lastOkAt: new Date(Date.now() - 21 * 60_000),
      });
      const stale = await request(server()).get('/api/health/jobs').expect(503);
      expect(stale.body.jobs).toContainEqual(
        expect.objectContaining({ job: 'project-deadlines', stale: true }),
      );
      await db.getRepository(JobHeartbeat).update('project-deadlines', { lastOkAt: new Date() });
      await request(server()).get('/api/health/jobs').expect(200);
    } finally {
      process.env.JOBS_ENABLED = previous;
    }
  });
});
