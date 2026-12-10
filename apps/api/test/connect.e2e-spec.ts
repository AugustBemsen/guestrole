import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { Creator } from '../src/modules/creators/creator.entity';
import { EmailProvider } from '../src/modules/emails/email.provider';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { ProjectLifecycleService } from '../src/modules/projects/project-lifecycle.service';
import { ConnectService } from '../src/modules/stripe/connect.service';
import { type ConnectAccount, StripeGateway } from '../src/modules/stripe/stripe.gateway';
import { User } from '../src/modules/users/entities/user.entity';
import { accessTokenFor, makeCreator, makeProject, makeRole, uniq } from './fixtures';

const DAY = 24 * 60 * 60 * 1000;

/** In-memory Stripe: no network, no keys. Accounts start in onboarding. */
class FakeStripe {
  accounts = new Map<string, ConnectAccount>();
  created = 0;

  install(gateway: StripeGateway) {
    vi.spyOn(gateway, 'createExpressAccount').mockImplementation(async () => {
      // Simulate Stripe latency so concurrent starts overlap.
      await new Promise((r) => setTimeout(r, 30));
      this.created++;
      const account: ConnectAccount = {
        id: uniq('acct_'),
        detailsSubmitted: false,
        chargesEnabled: false,
        payoutsEnabled: false,
        transfers: 'inactive',
        currentlyDue: ['external_account'],
        pastDue: [],
        disabledReason: null,
      };
      this.accounts.set(account.id, account);
      return account;
    });
    vi.spyOn(gateway, 'retrieveAccount').mockImplementation(async (id) => {
      const account = this.accounts.get(id);
      if (!account) throw new Error('No such account');
      return account;
    });
    vi.spyOn(gateway, 'createOnboardingLink').mockImplementation(async (id, urls) => ({
      url: `https://connect.stripe.test/setup/${id}?return=${encodeURIComponent(urls.returnUrl)}`,
      expiresAt: new Date(Date.now() + 300_000),
    }));
    vi.spyOn(gateway, 'createDashboardLink').mockImplementation(async (id) => ({
      url: `https://connect.stripe.test/express/${id}`,
    }));
  }

  complete(id: string) {
    const account = this.accounts.get(id)!;
    Object.assign(account, {
      detailsSubmitted: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      transfers: 'active',
      currentlyDue: [],
    });
    return account;
  }
}

// GR-8: Stripe Connect Express onboarding and readiness.
describe('Stripe Connect onboarding (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let connect: ConnectService;
  let outbox: PreviewEmailProvider['outbox'];
  let stripe: FakeStripe;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    connect = app.get(ConnectService);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
  });
  beforeEach(() => {
    stripe = new FakeStripe();
    stripe.install(app.get(StripeGateway));
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();

  async function signedInCreator() {
    const creator = await makeCreator(db, { stripeReady: false });
    return { creator, auth: `Bearer ${await accessTokenFor(app, creator)}` };
  }

  async function accountIdOf(creatorId: string) {
    const row = await db
      .getRepository(Creator)
      .createQueryBuilder('c')
      .addSelect(['c.stripeAccountId', 'c.stripeRequirementsDue'])
      .where('c.id = :creatorId', { creatorId })
      .getOneOrFail();
    return row;
  }

  it('needs a signed-in creator', async () => {
    await request(server()).post('/api/stripe/connect/start').expect(401);
  });

  it('creates one Express account and returns an onboarding link', async () => {
    const { creator, auth } = await signedInCreator();
    const first = await request(server())
      .post('/api/stripe/connect/start')
      .set('Authorization', auth)
      .expect(200);
    const { stripeAccountId } = await accountIdOf(creator.id);
    expect(stripeAccountId).toMatch(/^acct_/);
    expect(first.body.url).toContain(stripeAccountId);
    expect(first.body.url).toContain(encodeURIComponent('/studio/stripe/return'));

    // Calling again (or the refresh page) reuses the account.
    await request(server())
      .post('/api/stripe/connect/start')
      .set('Authorization', auth)
      .expect(200);
    await request(server())
      .post('/api/stripe/connect/refresh')
      .set('Authorization', auth)
      .expect(200);
    expect(stripe.created).toBe(1);
    expect((await accountIdOf(creator.id)).stripeAccountId).toBe(stripeAccountId);
  });

  it('creates only one account when start is called concurrently', async () => {
    const { creator, auth } = await signedInCreator();
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(server()).post('/api/stripe/connect/start').set('Authorization', auth),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(stripe.created).toBe(1);
    const { stripeAccountId } = await accountIdOf(creator.id);
    expect(new Set(results.map((r) => r.body.url)).size).toBe(1);
    expect(results[0].body.url).toContain(stripeAccountId);
  });

  it('updates readiness on return and unlocks publishing', async () => {
    const { creator, auth } = await signedInCreator();
    const project = await makeProject(db, creator.id);
    await makeRole(db, project.id);
    const lifecycle = app.get(ProjectLifecycleService);

    await request(server())
      .post('/api/stripe/connect/start')
      .set('Authorization', auth)
      .expect(200);
    const notYet = await request(server())
      .post('/api/stripe/connect/sync')
      .set('Authorization', auth)
      .expect(200);
    expect(notYet.body).toEqual({
      connected: true,
      stripeReady: false,
      requirementsDue: ['external_account'],
    });
    expect((await lifecycle.publishBlockers(db.manager, project)).map((r) => r.code)).toContain(
      'stripe_not_ready',
    );

    stripe.complete((await accountIdOf(creator.id)).stripeAccountId!);
    const done = await request(server())
      .post('/api/stripe/connect/sync')
      .set('Authorization', auth)
      .expect(200);
    expect(done.body).toEqual({ connected: true, stripeReady: true, requirementsDue: [] });
    expect((await lifecycle.publishBlockers(db.manager, project)).map((r) => r.code)).not.toContain(
      'stripe_not_ready',
    );

    const status = await request(server())
      .get('/api/stripe/connect/status')
      .set('Authorization', auth)
      .expect(200);
    expect(status.body.stripeReady).toBe(true);
  });

  it('reports not connected before start, and refuses a dashboard link', async () => {
    const { auth } = await signedInCreator();
    const status = await request(server())
      .get('/api/stripe/connect/status')
      .set('Authorization', auth)
      .expect(200);
    expect(status.body).toEqual({ connected: false, stripeReady: false, requirementsDue: [] });
    await request(server())
      .post('/api/stripe/connect/dashboard')
      .set('Authorization', auth)
      .expect(404);
  });

  it('returns an Express dashboard login link only once onboarding is submitted (C11)', async () => {
    const { creator, auth } = await signedInCreator();
    await request(server())
      .post('/api/stripe/connect/start')
      .set('Authorization', auth)
      .expect(200);
    const { stripeAccountId } = await accountIdOf(creator.id);
    const early = await request(server())
      .post('/api/stripe/connect/dashboard')
      .set('Authorization', auth)
      .expect(409);
    expect(early.body.error).toBe('stripe_onboarding_incomplete');

    stripe.complete(stripeAccountId!);
    const res = await request(server())
      .post('/api/stripe/connect/dashboard')
      .set('Authorization', auth)
      .expect(200);
    expect(res.body.url).toBe(`https://connect.stripe.test/express/${stripeAccountId}`);
  });

  it('applies account.updated: readiness drops and C-E05 goes out at most once per 24 h', async () => {
    const { creator, auth } = await signedInCreator();
    await request(server())
      .post('/api/stripe/connect/start')
      .set('Authorization', auth)
      .expect(200);
    const { stripeAccountId } = await accountIdOf(creator.id);
    const user = await db.getRepository(User).findOneByOrFail({ id: creator.userId });
    const sentC05 = () => outbox.filter((e) => e.to === user.email && e.template === 'C-E05');

    const account = stripe.complete(stripeAccountId!);
    const t0 = new Date();
    expect((await connect.applyAccount(account, t0)).stripeReady).toBe(true);
    expect(sentC05()).toHaveLength(0);

    // Stripe asks for more information: payouts pause and something is due.
    const needsAction = {
      ...account,
      payoutsEnabled: false,
      currentlyDue: ['individual.id_number'],
    };
    const status = await connect.applyAccount(needsAction, new Date(t0.getTime() + 1000));
    expect(status).toEqual({
      connected: true,
      stripeReady: false,
      requirementsDue: ['individual.id_number'],
    });
    expect(sentC05()).toHaveLength(1);
    expect(sentC05()[0].text).toContain('/studio/payouts');

    await connect.applyAccount(needsAction, new Date(t0.getTime() + DAY / 2));
    expect(sentC05()).toHaveLength(1);

    await connect.applyAccount(needsAction, new Date(t0.getTime() + DAY + 2000));
    expect(sentC05()).toHaveLength(2);

    expect((await db.getRepository(Creator).findOneByOrFail({ id: creator.id })).stripeReady).toBe(
      false,
    );
  });

  it('ignores account.updated for an unknown account', async () => {
    const status = await connect.applyAccount({
      id: uniq('acct_'),
      detailsSubmitted: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      transfers: 'active',
      currentlyDue: [],
      pastDue: [],
      disabledReason: null,
    });
    expect(status.connected).toBe(false);
  });
});
