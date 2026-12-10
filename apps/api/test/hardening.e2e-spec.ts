import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { MaterialAccessState, PaymentStatus, SpotState } from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { CastingService } from '../src/modules/casting/casting.service';
import { EmailProvider } from '../src/modules/emails/email.provider';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { CleanupJob } from '../src/modules/materials/cleanup.job';
import { Material } from '../src/modules/materials/entities/material.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StorageService } from '../src/modules/storage/storage.service';
import {
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
  uniq,
} from './fixtures';

const DAY = 24 * 3600_000;

// GR-34: security headers, rate limits, abandoned-upload cleanup, server-error alerts.
describe('hardening (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let outbox: PreviewEmailProvider['outbox'];

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
  });
  afterEach(() => {
    process.env.RATE_LIMIT_ENABLED = 'false';
    vi.restoreAllMocks();
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();
  /** Rate limits on, counters from earlier runs gone (they live in Postgres). */
  async function limitsOn() {
    await db.query(`DELETE FROM "rate_limits"`);
    process.env.RATE_LIMIT_ENABLED = 'true';
  }

  it('sends strict security headers on every response', async () => {
    const res = await request(server()).get('/api/health');
    expect(res.headers['content-security-policy']).toBe(
      "default-src 'none';frame-ancestors 'none';base-uri 'none';form-action 'none'",
    );
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(res.headers['referrer-policy']).toBe('strict-origin');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('the login limit applies to login only, per IP and email', async () => {
    await limitsOn();
    // The public casting page was once capped by the login throttler (10 per 15 minutes).
    for (let i = 0; i < 15; i++) {
      await request(server())
        .get(`/api/public/creators/${uniq('nobody')}`)
        .expect(404);
    }
    const email = `${uniq('target')}@test.local`;
    for (let i = 0; i < 10; i++) {
      await request(server())
        .post('/api/auth/login')
        .send({ email, password: 'wrong-password' })
        .expect(401);
    }
    const blocked = await request(server())
      .post('/api/auth/login')
      .send({ email, password: 'wrong-password' })
      .expect(429);
    expect(Number(blocked.headers['retry-after-login'])).toBeGreaterThan(0);
    // Another account from the same IP still gets its own budget.
    await request(server())
      .post('/api/auth/login')
      .send({ email: `${uniq('other')}@test.local`, password: 'wrong-password' })
      .expect(401);
    // Counters are in Postgres, so every API instance shares them.
    const [{ count }] = await db.query(`SELECT count(*)::int AS "count" FROM "rate_limits"`);
    expect(count).toBeGreaterThan(0);
  });

  it('tight limits on draft creation and checkout; webhooks are never limited', async () => {
    await limitsOn();
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id);
    const role = await makeRole(db, project.id);
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      const res = await request(server())
        .post('/api/participants')
        .send({ roleId: role.id, name: 'Fan', email: `${uniq('f')}@test.local` });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 20).every((s) => s !== 429)).toBe(true);
    expect(statuses[20]).toBe(429);

    // Stripe retries in bursts: 120 deliveries in a minute are all processed (400 here: no signature).
    for (let i = 0; i < 120; i++) {
      const res = await request(server()).post('/api/stripe/webhook').send({});
      expect(res.status).not.toBe(429);
    }
  });

  it('deletes uploads nobody paid for after 7 idle days, and nothing else', async () => {
    const storage = app.get(StorageService);
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id);
    const role = await makeRole(db, project.id, { totalSpots: 4 });
    const old = new Date(Date.now() - 8 * DAY);
    const age = async (participantId: string) => {
      await db.query(`UPDATE "participants" SET "updated_at" = $2 WHERE "id" = $1`, [
        participantId,
        old,
      ]);
      await db.query(`UPDATE "materials" SET "created_at" = $2 WHERE "participant_id" = $1`, [
        participantId,
        old,
      ]);
    };

    // Abandoned: never checked out, idle 8 days. One file really exists in storage.
    const abandoned = await makeCompleteParticipant(db, role);
    const key = storage.newKey('private');
    await storage.put('private', key, Buffer.from('jpeg bytes'), 'image/jpeg');
    await db.query(
      `UPDATE "materials" SET "object_key" = $2 WHERE "id" = (
      SELECT "id" FROM "materials" WHERE "participant_id" = $1 LIMIT 1)`,
      [abandoned.id, key],
    );
    await age(abandoned.id);

    // Expired checkout, idle 8 days: abandoned too.
    const expired = await makeCompleteParticipant(db, role);
    const spots = await db.getRepository(Spot).find({ where: { roleId: role.id } });
    const expiredOrder = await occupySpot(db, role, spots[0], SpotState.Reserved);
    await db.getRepository(Order).update(expiredOrder.id, {
      participantId: expired.id,
      paymentStatus: PaymentStatus.Expired,
    });
    await db.getRepository(Spot).update(spots[0].id, { state: SpotState.Available, orderId: null });
    await age(expired.id);

    // Kept: a paid fan, a fan mid-checkout, and a draft active yesterday.
    const paid = await makeCompleteParticipant(db, role);
    const paidOrder = await occupySpot(db, role, spots[1], SpotState.Sold);
    await db.getRepository(Order).update(paidOrder.id, { participantId: paid.id });
    await db.getRepository(Participant).update(paid.id, { orderId: paidOrder.id });
    await age(paid.id);
    const paying = await makeCompleteParticipant(db, role);
    const pendingOrder = await occupySpot(db, role, spots[2], SpotState.Reserved);
    await db.getRepository(Order).update(pendingOrder.id, { participantId: paying.id });
    await age(paying.id);
    const recent = await makeCompleteParticipant(db, role);

    // An upload slot the paid fan never confirmed, 8 days old: removed.
    const unconfirmed = await db.getRepository(Material).save({
      participantId: paid.id,
      slot: 'photo_left',
      objectKey: storage.newKey('private'),
      mime: 'image/jpeg',
      sizeBytes: 1000,
      verifiedAt: null,
    });
    await db.query(`UPDATE "materials" SET "created_at" = $2 WHERE "id" = $1`, [
      unconfirmed.id,
      old,
    ]);

    expect(await storage.head('private', key)).not.toBeNull();
    const result = await app.get(CleanupJob).run();
    expect(result.participants).toBeGreaterThanOrEqual(2);

    const live = (participantId: string) => db.getRepository(Material).countBy({ participantId });
    for (const p of [abandoned, expired]) {
      expect(await live(p.id)).toBe(0);
      const rows = await db
        .getRepository(Material)
        .find({ where: { participantId: p.id }, withDeleted: true });
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((m) => m.accessState === MaterialAccessState.Deleted && m.deletedAt)).toBe(
        true,
      );
      const person = await db
        .getRepository(Participant)
        .createQueryBuilder('p')
        .addSelect(['p.name', 'p.email'])
        .where('p.id = :id', { id: p.id })
        .getOneOrFail();
      expect(person).toMatchObject({ name: null, email: null });
    }
    expect(await storage.head('private', key)).toBeNull();

    expect(await live(paid.id)).toBeGreaterThan(0);
    expect(
      await db
        .getRepository(Material)
        .findOne({ where: { id: unconfirmed.id }, withDeleted: true }),
    ).toMatchObject({ accessState: MaterialAccessState.Deleted });
    expect(await live(paying.id)).toBeGreaterThan(0);
    expect(await live(recent.id)).toBeGreaterThan(0);

    // Running again changes nothing.
    const again = await app.get(CleanupJob).run();
    expect(again.files).toBe(0);
  });

  it('a server error alerts the admin once per route and hour, without personal data', async () => {
    // The alert key carries the hour: forget alerts from an earlier run in this hour.
    await db.query(
      `DELETE FROM "email_events" WHERE "idempotency_key" LIKE 'alert:server_error:%'`,
    );
    vi.spyOn(app.get(CastingService), 'creatorPage').mockRejectedValue(
      new Error('boom for fan@example.com with pm/abc/def'),
    );
    const slug = uniq('slug');
    await request(server()).get(`/api/public/creators/${slug}`).expect(500);
    await request(server()).get(`/api/public/creators/${slug}`).expect(500);
    await new Promise((r) => setTimeout(r, 50));
    const alerts = outbox.filter(
      (m) => m.template === 'A-ALERT' && m.text.includes('/public/creators/:slug'),
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0].text).toContain('[email]');
    expect(alerts[0].text).toContain('[object-key]');
    expect(alerts[0].text).not.toContain('fan@example.com');
    expect(alerts[0].text).not.toContain(slug);
  });
});
