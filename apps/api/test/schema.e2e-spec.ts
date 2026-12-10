import 'reflect-metadata';
import { PaymentStatus, ProjectStatus, SpotState } from '@guestrole/shared';
import { DataSource, QueryFailedError } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildDataSourceOptions } from '../src/database/database.config';
import { Order } from '../src/modules/orders/entities/order.entity';
import { StripeEvent } from '../src/modules/payments/entities/stripe-event.entity';
import { Project } from '../src/modules/projects/entities/project.entity';
import { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { makeCreator, makeProject, makeRole, uniq } from './fixtures';

/** Postgres error code for the failed constraint, or undefined if the promise resolved. */
async function pgError(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (err) {
    expect(err).toBeInstanceOf(QueryFailedError);
    return (err as QueryFailedError & { code: string }).code;
  }
}
const UNIQUE = '23505';
const CHECK = '23514';

// GR-4: the database itself rejects invalid states, whatever the app code does.
describe('core schema constraints (e2e)', () => {
  let db: DataSource;

  beforeAll(async () => {
    db = await new DataSource({
      ...buildDataSourceOptions(),
      migrations: [],
      migrationsRun: false,
    }).initialize();
  });
  afterAll(() => db.destroy());

  async function pendingOrder(role: Role, spot: Spot) {
    return db.getRepository(Order).save({
      roleId: role.id,
      spotId: spot.id,
      buyerName: 'Fan',
      buyerEmail: 'fan@test.local',
      roleSnapshot: {} as Order['roleSnapshot'],
      grossCents: role.priceCents,
      commissionCents: Math.round(role.priceCents / 10),
      paymentStatus: PaymentStatus.Pending,
    });
  }

  it('allows only one active project per creator', async () => {
    const creator = await makeCreator(db);
    await makeProject(db, creator.id);
    expect(await pgError(makeProject(db, creator.id))).toBe(UNIQUE);
    expect(await pgError(makeProject(db, creator.id, { status: ProjectStatus.CastingOpen }))).toBe(
      UNIQUE,
    );
    // Finished projects don't count.
    await makeProject(db, creator.id, { status: ProjectStatus.Released });
    await makeProject(db, creator.id, { status: ProjectStatus.Cancelled });
  });

  it('frees the active slot once the draft is soft deleted', async () => {
    const creator = await makeCreator(db);
    const draft = await makeProject(db, creator.id);
    await db.getRepository(Project).softDelete(draft.id);
    await makeProject(db, creator.id);
  });

  it('rejects two live orders on the same spot', async () => {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id);
    const role = await makeRole(db, project.id);
    const spot = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id });
    const first = await pendingOrder(role, spot);
    expect(await pgError(pendingOrder(role, spot))).toBe(UNIQUE);
    // Once the first expires, the spot can be ordered again.
    await db.getRepository(Order).update(first.id, { paymentStatus: PaymentStatus.Expired });
    await pendingOrder(role, spot);
  });

  it('keeps spot numbers unique per role', async () => {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id);
    const role = await makeRole(db, project.id);
    expect(
      await pgError(
        db
          .getRepository(Spot)
          .insert({ roleId: role.id, spotNumber: 1, state: SpotState.Available }),
      ),
    ).toBe(UNIQUE);
  });

  it('rejects a reserved spot without an order', async () => {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id);
    const role = await makeRole(db, project.id);
    expect(
      await pgError(
        db.getRepository(Spot).update({ roleId: role.id }, { state: SpotState.Reserved }),
      ),
    ).toBe(CHECK);
  });

  it('rejects a duplicate Stripe event', async () => {
    const id = `evt_${uniq()}`;
    await db
      .getRepository(StripeEvent)
      .insert({ id, type: 'checkout.session.completed', payload: {} });
    expect(
      await pgError(
        db
          .getRepository(StripeEvent)
          .insert({ id, type: 'checkout.session.completed', payload: {} }),
      ),
    ).toBe(UNIQUE);
  });

  it('rejects a role priced under 500 cents', async () => {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id);
    expect(await pgError(makeRole(db, project.id, { priceCents: 499 }))).toBe(CHECK);
    await makeRole(db, project.id, { priceCents: 500 });
  });

  it('rejects an uppercase slug or email', async () => {
    expect(await pgError(makeCreator(db, { slug: 'Not-Lower' }))).toBe(CHECK);
  });
});
