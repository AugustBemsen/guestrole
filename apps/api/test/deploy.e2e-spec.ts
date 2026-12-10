import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { ReservationSweeperJob } from '../src/modules/checkout/reservation-sweeper.job';
import { Creator } from '../src/modules/creators/creator.entity';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import { JobHeartbeat } from '../src/modules/ops/job-heartbeat.entity';
import { StripeEvent } from '../src/modules/payments/entities/stripe-event.entity';
import { makeCreator, uniq } from './fixtures';
import { signed, stripeEvent, testWebhookSecret } from './stripe-events';

const PLATFORM_SECRET = testWebhookSecret();
const CONNECT_SECRET = testWebhookSecret();

// GR-35: what production needs that local runs did not: the Connect webhook endpoint and heartbeats for every
// job the beta depends on.
describe('Deploy readiness (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;

  beforeAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = PLATFORM_SECRET;
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = CONNECT_SECRET;
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
  });
  afterAll(async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    await app.close();
  });

  const deliver = (event: object, secret: string) => {
    const { payload, header } = signed(event, secret);
    return request(app.getHttpServer())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', header)
      .send(payload);
  };
  const accountUpdated = (accountId: string) =>
    stripeEvent('account.updated', {
      id: accountId,
      object: 'account',
      details_submitted: true,
      charges_enabled: true,
      payouts_enabled: true,
      capabilities: { transfers: 'active' },
      requirements: { currently_due: [], past_due: [], disabled_reason: null },
    });

  it('accepts account.updated signed by the Connect endpoint secret', async () => {
    const creator = await makeCreator(db, { stripeAccountId: uniq('acct_'), stripeReady: false });
    const event = { ...accountUpdated(creator.stripeAccountId!), account: creator.stripeAccountId };
    await deliver(event, CONNECT_SECRET).expect(200);
    expect((await db.getRepository(Creator).findOneByOrFail({ id: creator.id })).stripeReady).toBe(
      true,
    );
  });

  it('still accepts the platform secret and rejects any other secret', async () => {
    const creator = await makeCreator(db, { stripeAccountId: uniq('acct_'), stripeReady: false });
    await deliver(accountUpdated(creator.stripeAccountId!), testWebhookSecret()).expect(400);
    await deliver(accountUpdated(creator.stripeAccountId!), PLATFORM_SECRET).expect(200);
  });

  it('acknowledges but ignores an event from the other Stripe mode', async () => {
    const creator = await makeCreator(db, { stripeAccountId: uniq('acct_'), stripeReady: false });
    const event = { ...accountUpdated(creator.stripeAccountId!), livemode: true };
    const res = await deliver(event, CONNECT_SECRET).expect(200);
    expect(res.body).toEqual({ received: true, duplicate: false, ignored: 'other_mode' });
    expect((await db.getRepository(Creator).findOneByOrFail({ id: creator.id })).stripeReady).toBe(
      false,
    );
    expect(await db.getRepository(StripeEvent).countBy({ id: event.id })).toBe(0);
  });

  it('records heartbeats for the reservation sweeper and the email outbox', async () => {
    await db.getRepository(JobHeartbeat).delete(['reservation-sweeper', 'email-outbox']);
    const previous = process.env.JOBS_ENABLED;
    process.env.JOBS_ENABLED = 'true';
    try {
      await app.get(ReservationSweeperJob).tick();
      await app.get(EmailOutboxJob).tick();
    } finally {
      process.env.JOBS_ENABLED = previous;
    }
    for (const job of ['reservation-sweeper', 'email-outbox']) {
      const row = await db.getRepository(JobHeartbeat).findOneByOrFail({ job });
      expect(row.lastOkAt).toBeInstanceOf(Date);
      expect(row.lastError).toBeNull();
    }
  });
});
