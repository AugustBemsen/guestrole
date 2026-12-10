import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { ActionTokenPurpose, ProjectStatus, SpotState } from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { ActionTokensService } from '../src/modules/auth/action-tokens.service';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StripeGateway } from '../src/modules/stripe/stripe.gateway';
import { FakeStripe } from './fake-stripe';
import {
  accessTokenFor,
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
} from './fixtures';

// GR-19: roles list with locking, edit, add spots while casting is open, delete unsold role.
describe('role management (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
  });
  beforeEach(() => new FakeStripe().install(app.get(StripeGateway)));
  afterAll(() => app.close());

  const server = () => app.getHttpServer();

  async function liveProject(status: ProjectStatus = ProjectStatus.CastingOpen, totalSpots = 1) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, { status, publishedAt: new Date() });
    const role = await makeRole(db, project.id, { priceCents: 2000, totalSpots });
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    return { creator, project, role, auth };
  }

  async function sellFirstSpot(role: Role) {
    const spot = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id, spotNumber: 1 });
    await occupySpot(db, role, spot, SpotState.Sold);
    await db.getRepository(Role).update(role.id, { locked: true });
  }

  it('lists roles with spot counts, locked and editable flags, only for the owner', async () => {
    const { project, role, auth } = await liveProject(ProjectStatus.CastingOpen, 3);
    await sellFirstSpot(role);
    const spot2 = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id, spotNumber: 2 });
    await occupySpot(db, role, spot2, SpotState.Reserved);

    const res = await request(server())
      .get(`/api/projects/${project.id}/roles`)
      .set('Authorization', auth)
      .expect(200);
    expect(res.body).toEqual([
      expect.objectContaining({
        id: role.id,
        totalSpots: 3,
        locked: true,
        editable: false,
        spots: { sold: 1, reserved: 1, available: 1 },
      }),
    ]);

    const other = await liveProject();
    await request(server())
      .get(`/api/projects/${project.id}/roles`)
      .set('Authorization', other.auth)
      .expect(404);
    await request(server())
      .patch(`/api/roles/${role.id}`)
      .set('Authorization', other.auth)
      .send({ name: 'Hijack' })
      .expect(404);
    await request(server()).get(`/api/projects/${project.id}/roles`).expect(401);
  });

  it('rejects any change to a locked role, including fewer spots', async () => {
    const { role, auth } = await liveProject(ProjectStatus.CastingOpen, 2);
    await sellFirstSpot(role);
    for (const body of [{ priceCents: 3000 }, { description: 'new' }, { totalSpots: 1 }]) {
      const res = await request(server())
        .patch(`/api/roles/${role.id}`)
        .set('Authorization', auth)
        .send(body)
        .expect(409);
      expect(res.body.error).toBe('role_locked');
    }
    expect((await db.getRepository(Role).findOneByOrFail({ id: role.id })).priceCents).toBe(2000);
  });

  it('adds spots to a sold-out locked role and the next checkout gets a new spot', async () => {
    const { role, auth } = await liveProject();
    await sellFirstSpot(role);
    const res = await request(server())
      .post(`/api/roles/${role.id}/spots`)
      .set('Authorization', auth)
      .send({ count: 2 })
      .expect(200);
    expect(res.body).toMatchObject({
      totalSpots: 3,
      locked: true,
      spots: { sold: 1, reserved: 0, available: 2 },
    });

    const fan = await makeCompleteParticipant(db, role);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, fan.id, 3600);
    const paid = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .expect(200);
    const order = await db.getRepository(Order).findOneByOrFail({ id: paid.body.orderId });
    const spot = await db.getRepository(Spot).findOneByOrFail({ id: order.spotId });
    expect(spot.spotNumber).toBeGreaterThanOrEqual(2);
  });

  it('adds spots only while casting is open, 1 to 100 at a time', async () => {
    for (const [status, error] of [
      [ProjectStatus.Draft, 'project_not_live'],
      [ProjectStatus.InProduction, 'casting_closed'],
      [ProjectStatus.Released, 'casting_closed'],
    ] as const) {
      const { role, auth } = await liveProject(status);
      const res = await request(server())
        .post(`/api/roles/${role.id}/spots`)
        .set('Authorization', auth)
        .send({ count: 1 })
        .expect(409);
      expect(res.body.error).toBe(error);
    }
    const { role, auth } = await liveProject();
    for (const count of [0, 101, 1.5]) {
      await request(server())
        .post(`/api/roles/${role.id}/spots`)
        .set('Authorization', auth)
        .send({ count })
        .expect(400);
    }
  });

  it('blocks edit and delete while a checkout is in progress', async () => {
    const { project, role, auth } = await liveProject();
    await makeRole(db, project.id);
    const spot = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id });
    await occupySpot(db, role, spot, SpotState.Reserved);
    const edit = await request(server())
      .patch(`/api/roles/${role.id}`)
      .set('Authorization', auth)
      .send({ name: 'New name' })
      .expect(409);
    expect(edit.body.error).toBe('role_reserved');
    const del = await request(server())
      .delete(`/api/roles/${role.id}`)
      .set('Authorization', auth)
      .expect(409);
    expect(del.body.error).toBe('role_reserved');
  });

  it('edits an unsold role, including its spot count', async () => {
    const { role, auth } = await liveProject(ProjectStatus.Draft, 3);
    const res = await request(server())
      .patch(`/api/roles/${role.id}`)
      .set('Authorization', auth)
      .send({ name: ' Barista ', priceCents: 2500, totalSpots: 2 })
      .expect(200);
    expect(res.body).toMatchObject({
      name: 'Barista',
      priceCents: 2500,
      totalSpots: 2,
      editable: true,
      spots: { sold: 0, reserved: 0, available: 2 },
    });
    await request(server())
      .patch(`/api/roles/${role.id}`)
      .set('Authorization', auth)
      .send({ priceCents: 499 })
      .expect(400);
    const grown = await request(server())
      .patch(`/api/roles/${role.id}`)
      .set('Authorization', auth)
      .send({ totalSpots: 4 })
      .expect(200);
    expect(grown.body.spots.available).toBe(4);
  });

  it('adds a role to a live sold-out project, which reopens it', async () => {
    const { project, role, auth } = await liveProject();
    await sellFirstSpot(role);
    const res = await request(server())
      .post(`/api/projects/${project.id}/roles`)
      .set('Authorization', auth)
      .send({ name: 'Extra', priceCents: 1500, totalSpots: 2 })
      .expect(201);
    expect(res.body).toMatchObject({
      name: 'Extra',
      locked: false,
      spots: { sold: 0, reserved: 0, available: 2 },
    });
    expect(
      await db.getRepository(Spot).countBy({ roleId: res.body.id, state: SpotState.Available }),
    ).toBe(2);

    const closed = await liveProject(ProjectStatus.InProduction);
    await request(server())
      .post(`/api/projects/${closed.project.id}/roles`)
      .set('Authorization', closed.auth)
      .send({ name: 'Late', priceCents: 1500, totalSpots: 1 })
      .expect(409);
  });

  it('deletes an unsold role, but never a locked one or the last role of a live project', async () => {
    const { project, role, auth } = await liveProject();
    const last = await request(server())
      .delete(`/api/roles/${role.id}`)
      .set('Authorization', auth)
      .expect(409);
    expect(last.body.error).toBe('last_role');

    const extra = await makeRole(db, project.id, { totalSpots: 2 });
    await request(server()).delete(`/api/roles/${extra.id}`).set('Authorization', auth).expect(204);
    expect(await db.getRepository(Role).findOneBy({ id: extra.id })).toBeNull();
    expect(await db.getRepository(Spot).countBy({ roleId: extra.id })).toBe(0);

    await makeRole(db, project.id);
    await sellFirstSpot(role);
    const locked = await request(server())
      .delete(`/api/roles/${role.id}`)
      .set('Authorization', auth)
      .expect(409);
    expect(locked.body.error).toBe('role_locked');
  });

  it('a draft on a deleted role gets a clear answer at Pay', async () => {
    const { project, role, auth } = await liveProject();
    await makeRole(db, project.id);
    const fan = await makeCompleteParticipant(db, role);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, fan.id, 3600);
    await request(server()).delete(`/api/roles/${role.id}`).set('Authorization', auth).expect(204);
    const res = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .expect(409);
    expect(res.body.error).toBe('role_unavailable');
  });
});
