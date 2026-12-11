import 'reflect-metadata';
import '../src/common/crud.setup';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  ActionTokenPurpose,
  MaterialAccessState,
  PaymentStatus,
  ProjectStatus,
  SpotState,
  UserRole,
} from '@guestrole/shared';
import * as argon2 from 'argon2';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { ActionTokensService } from '../src/modules/auth/action-tokens.service';
import { CreatorSlugHistory } from '../src/modules/creators/creator-slug-history.entity';
import { Material } from '../src/modules/materials/entities/material.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { CastLinkService } from '../src/modules/participant-access/cast-link.service';
import type { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StripeGateway } from '../src/modules/stripe/stripe.gateway';
import { User } from '../src/modules/users/entities/user.entity';
import { FakeStripe } from './fake-stripe';
import {
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
  uniq,
} from './fixtures';

const PASSWORD = 'admin-password-for-tests';
const REASON = 'Verification issue (ticket 7)';

// Nai, 11 Dec: a restricted creator's public profile is hidden and nobody can start a new purchase; fans who
// already bought keep their casting page, materials and support.
describe('restricted creator (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let stripe: FakeStripe;
  let adminAuth: string;

  beforeAll(async () => {
    process.env.GIFTS_ENABLED = 'true';
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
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
  beforeEach(() => {
    stripe = new FakeStripe();
    stripe.install(app.get(StripeGateway));
  });
  afterAll(async () => {
    delete process.env.GIFTS_ENABLED;
    await app.close();
  });

  const server = () => app.getHttpServer();
  const restrict = (creatorId: string, on = true) =>
    request(server())
      .post(`/api/admin/creators/${creatorId}/${on ? 'restrict' : 'unrestrict'}`)
      .set('Authorization', adminAuth)
      .send({ reason: REASON })
      .expect(200);

  async function live() {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
      title: 'Night Shift',
    });
    const role = await makeRole(db, project.id, { priceCents: 2500, totalSpots: 5 });
    return { creator, project, role };
  }

  async function draftFan(role: Role) {
    const participant = await makeCompleteParticipant(db, role);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, participant.id, 3600);
    return { participant, token };
  }

  async function paidFan(role: Role) {
    const participant = await makeCompleteParticipant(db, role);
    const spot = await db
      .getRepository(Spot)
      .findOneByOrFail({ roleId: role.id, state: SpotState.Available });
    const order = await occupySpot(db, role, spot, SpotState.Sold);
    await db.getRepository(Order).update(order.id, { participantId: participant.id });
    await db.getRepository(Participant).update(participant.id, { orderId: order.id });
    await db
      .getRepository(Material)
      .update({ participantId: participant.id }, { accessState: MaterialAccessState.Available });
    return {
      participant,
      order,
      token: (await app.get(CastLinkService).issue(participant.id)).token,
    };
  }

  const giftBody = (role: Role) => ({
    checkoutKey: randomUUID(),
    roleId: role.id,
    buyerName: 'Alex Buyer',
    buyerEmail: `${uniq('buyer')}@test.local`,
    recipientName: 'Sam',
    recipientEmail: `${uniq('sam')}@test.local`,
    acknowledged: true,
  });

  const pages = (slug: string, shortId: string, roleId: string) => [
    `/api/public/creators/${slug}`,
    `/api/public/creators/${slug}/projects/${shortId}`,
    `/api/public/creators/${slug}/projects/${shortId}/roles/${roleId}`,
  ];

  it('hides the profile and casting pages (old slugs too) and shows them again when lifted', async () => {
    const { creator, project, role } = await live();
    const oldSlug = uniq('old');
    await db.getRepository(CreatorSlugHistory).save({ creatorId: creator.id, oldSlug });
    for (const slug of [creator.slug!, oldSlug]) {
      for (const path of pages(slug, project.shortId, role.id)) {
        await request(server()).get(path).expect(200);
      }
    }
    await restrict(creator.id);
    const hidden = await request(server()).get(`/api/public/creators/${creator.slug}`).expect(404);
    const unknown = await request(server())
      .get(`/api/public/creators/${uniq('nobody')}`)
      .expect(404);
    // Indistinguishable from a creator who does not exist.
    expect(hidden.body).toEqual(unknown.body);
    for (const slug of [creator.slug!, oldSlug]) {
      for (const path of pages(slug, project.shortId, role.id)) {
        await request(server()).get(path).expect(404);
      }
    }
    await restrict(creator.id, false);
    for (const path of pages(creator.slug!, project.shortId, role.id)) {
      await request(server()).get(path).expect(200);
    }
  });

  it('refuses every new purchase: draft, checkout and gift checkout', async () => {
    const { creator, role } = await live();
    const { token } = await draftFan(role);
    await restrict(creator.id);

    const draft = await request(server())
      .post('/api/participants')
      .send({ roleId: role.id, name: 'Sam Fan', email: `${uniq('f')}@test.local` })
      .expect(409);
    expect(draft.body.error).toBe('creator_unavailable');
    const pay = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .send({})
      .expect(409);
    expect(pay.body.error).toBe('creator_unavailable');
    const gift = await request(server())
      .post('/api/gifts/checkout')
      .send(giftBody(role))
      .expect(409);
    expect(gift.body.error).toBe('creator_unavailable');
    expect(stripe.sessions.size).toBe(0);
    expect(await db.getRepository(Order).countBy({ roleId: role.id })).toBe(0);
    const spots = await db.getRepository(Spot).findBy({ roleId: role.id });
    expect(spots.every((s) => s.state === SpotState.Available)).toBe(true);

    // Lifted: buying works again.
    await restrict(creator.id, false);
    await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .send({})
      .expect(200);
  });

  it('releases checkouts already open, frees their spots and expires their Stripe sessions', async () => {
    const { creator, role } = await live();
    const a = await draftFan(role);
    const opened = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', a.token)
      .send({})
      .expect(200);
    const gift = await request(server())
      .post('/api/gifts/checkout')
      .send(giftBody(role))
      .expect(200);
    const res = await restrict(creator.id);
    expect(res.body).toEqual({ restricted: true, releasedCheckouts: 2 });
    for (const orderId of [opened.body.orderId, gift.body.orderId]) {
      const o = await db.getRepository(Order).findOneByOrFail({ id: orderId });
      expect(o.paymentStatus).toBe(PaymentStatus.Expired);
    }
    expect(stripe.expired.length).toBe(2);
    const spots = await db.getRepository(Spot).findBy({ roleId: role.id });
    expect(spots.every((s) => s.state === SpotState.Available)).toBe(true);
    // Coming back to Pay does not reopen it.
    const again = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', a.token)
      .send({})
      .expect(409);
    expect(again.body.error).toBe('creator_unavailable');
  });

  it('checkouts racing the restriction never leave an order open after it', async () => {
    const { creator, role } = await live();
    const fans = await Promise.all([1, 2, 3, 4].map(() => draftFan(role)));
    const [restricted, ...answers] = await Promise.all([
      request(server())
        .post(`/api/admin/creators/${creator.id}/restrict`)
        .set('Authorization', adminAuth)
        .send({ reason: REASON }),
      ...fans.map((f) =>
        request(server()).post('/api/checkout').set('X-Participant-Token', f.token).send({}),
      ),
    ]);
    expect(restricted.status).toBe(200);
    for (const a of answers) expect([200, 409]).toContain(a.status);
    expect(
      await db
        .getRepository(Order)
        .countBy({ roleId: role.id, paymentStatus: PaymentStatus.Pending }),
    ).toBe(0);
  });

  it('existing fans keep their casting page and materials', async () => {
    const { creator, role } = await live();
    const fan = await paidFan(role);
    await restrict(creator.id);
    const details = await request(server()).get(`/api/cast/${fan.token}`).expect(200);
    expect(details.body.participant.id).toBe(fan.participant.id);
    expect(details.body.supportEmail).toContain('@');
    await request(server()).get(`/api/cast/${fan.token}/materials`).expect(200);
  });
});
