import 'reflect-metadata';
import '../../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { ActionTokenPurpose, PaymentStatus, ProjectStatus, SpotState } from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { ActionTokensService } from '../../src/modules/auth/action-tokens.service';
import { Order } from '../../src/modules/orders/entities/order.entity';
import type { Role } from '../../src/modules/roles/entities/role.entity';
import { Spot } from '../../src/modules/roles/entities/spot.entity';
import { addSpots, editRole, RoleInUseError } from '../../src/modules/roles/role-edit';
import { Role as RoleEntity } from '../../src/modules/roles/entities/role.entity';
import { StripeGateway } from '../../src/modules/stripe/stripe.gateway';
import { FakeStripe } from '../fake-stripe';
import { makeCompleteParticipant, makeCreator, makeProject, makeRole } from '../fixtures';

// GR-17: no overselling under concurrent checkout, against real Postgres.
describe('race: last spot (harness)', () => {
  let app: INestApplication;
  let db: DataSource;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
  });
  beforeEach(() => new FakeStripe().install(app.get(StripeGateway)));
  afterAll(() => app.close());

  async function openRole(totalSpots: number) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
    });
    return makeRole(db, project.id, { totalSpots });
  }

  async function buyers(role: Role, n: number) {
    const tokens = app.get(ActionTokensService);
    return Promise.all(
      Array.from({ length: n }, async () => {
        const p = await makeCompleteParticipant(db, role);
        return (await tokens.issue(ActionTokenPurpose.ParticipantDraft, p.id, 3600)).token;
      }),
    );
  }

  const pay = (token: string) =>
    request(app.getHttpServer()).post('/api/checkout').set('X-Participant-Token', token);

  async function race(totalSpots: number, callers: number) {
    const role = await openRole(totalSpots);
    const tokens = await buyers(role, callers);
    const results = await Promise.all(tokens.map(pay));
    const statuses = results.map((r) => (r.status === 200 ? 'ok' : `${r.status}:${r.body.error}`));
    return { role, statuses };
  }

  it.each([
    [1, 20],
    [3, 50],
  ])('%i spot(s), %i concurrent buyers: exactly that many reservations', async (spots, callers) => {
    const { role, statuses } = await race(spots, callers);
    expect(statuses.filter((s) => s === 'ok')).toHaveLength(spots);
    expect(statuses.filter((s) => s === '409:sold_out')).toHaveLength(callers - spots);
    expect(
      await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Reserved }),
    ).toBe(spots);
    expect(
      await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Available }),
    ).toBe(0);
    expect(
      await db
        .getRepository(Order)
        .countBy({ roleId: role.id, paymentStatus: PaymentStatus.Pending }),
    ).toBe(spots);
  });

  it('rejects a creator edit once a fan has reserved, even when they race', async () => {
    for (let round = 0; round < 5; round++) {
      const role = await openRole(1);
      const [token] = await buyers(role, 1);
      const [checkout, edit] = await Promise.allSettled([
        pay(token),
        db.transaction((em) => editRole(em, role.id, { priceCents: 9900 })),
      ]);
      const paid = checkout.status === 'fulfilled' && checkout.value.status === 200;
      expect(paid).toBe(true);
      const order = await db.getRepository(Order).findOneByOrFail({ roleId: role.id });
      if (edit.status === 'fulfilled') {
        // The edit won the lock: the fan's order uses the new price.
        expect(order.grossCents).toBe(9900);
      } else {
        // The reservation won: the edit is refused and the price is unchanged.
        expect(edit.reason).toBeInstanceOf(RoleInUseError);
        expect(order.grossCents).toBe(1000);
      }
      // After the reservation exists, an edit is always refused.
      await expect(
        db.transaction((em) => editRole(em, role.id, { priceCents: 1200 })),
      ).rejects.toBeInstanceOf(RoleInUseError);
    }
  });

  it('lets the creator add spots while casting is open, even mid-checkout, without overselling', async () => {
    const role = await openRole(1);
    const tokens = await buyers(role, 10);
    const [results] = await Promise.all([
      Promise.all(tokens.map(pay)),
      db.transaction((em) => addSpots(em, role.id, 2)),
    ]);
    const ok = results.filter((r) => r.status === 200).length;
    const updated = await db.getRepository(RoleEntity).findOneByOrFail({ id: role.id });
    expect(updated.totalSpots).toBe(3);
    expect(await db.getRepository(Spot).countBy({ roleId: role.id })).toBe(3);
    // Whoever got in before the new spots existed could only take the first one.
    expect(ok).toBeGreaterThanOrEqual(1);
    expect(ok).toBeLessThanOrEqual(3);
    expect(
      await db.getRepository(Spot).countBy({ roleId: role.id, state: SpotState.Reserved }),
    ).toBe(ok);
    expect(await db.getRepository(Order).countBy({ roleId: role.id })).toBe(ok);

    // Sold out again, then more spots: the next buyer gets one.
    const [late] = await buyers(role, 1);
    if (ok === 3) await pay(late).expect(409);
    await db.transaction((em) => addSpots(em, role.id, 1));
    await pay(late).expect(200);
  });

  it('refuses to add spots once casting is closed', async () => {
    const role = await openRole(1);
    await db.query(`UPDATE "projects" SET "status" = 'in_production' WHERE "id" = $1`, [
      role.projectId,
    ]);
    await expect(db.transaction((em) => addSpots(em, role.id, 1))).rejects.toMatchObject({
      response: { error: 'casting_closed' },
    });
  });
});
