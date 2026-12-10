import 'reflect-metadata';
import '../src/common/crud.setup';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createApp } from '../src/app';
import { makeCreator, uniq } from './fixtures';

/**
 * GR-52: the CRUD read routes under attack. `/api/creators` is the app's only @Crud() controller; every case
 * here goes through the shared config and CrudFieldGuardInterceptor, so a new @Crud() controller inherits them.
 * Owner-scoped reads (`/creators/me/...`, `/projects/...`) are plain endpoints that take the creator from the
 * JWT; their cross-creator tests live with each feature.
 */
describe('CRUD read routes: hostile queries (GR-52)', () => {
  let app: INestApplication;
  let db: DataSource;
  let tag: string;
  let creator: { id: string; slug: string | null };
  let deleted: { id: string; slug: string | null };

  const list = (query: Record<string, unknown>) =>
    request(app.getHttpServer()).get('/api/creators').query(query);

  // Every column the controller must never leak or let a client probe.
  const PRIVATE = [
    'userId',
    'avatarKey',
    'stripeAccountId',
    'stripeRequirementsDue',
    'stripeRequirementsEmailedAt',
    'restrictedAt',
    'deletedAt',
    'profileCompletedAt',
  ];

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    tag = uniq('t');
    creator = await makeCreator(db, {
      slug: `${tag}a`,
      displayName: `${tag} Ada`,
      stripeAccountId: uniq('acct'),
      avatarKey: 'pa/avatars/secret.jpg',
    });
    await makeCreator(db, { slug: `${tag}b`, displayName: `${tag} Bo`, stripeReady: false });
    deleted = await makeCreator(db, { slug: `${tag}d`, displayName: `${tag} Gone` });
    await db.query(`UPDATE creators SET deleted_at = now() WHERE id = $1`, [deleted.id]);
  });

  afterAll(() => app.close());

  describe('field selection', () => {
    it('returns only the asked fields plus id', async () => {
      const res = await list({ fields: 'slug', filter: `slug||$eq||${creator.slug}` }).expect(200);
      expect(res.body.data).toEqual([{ id: creator.id, slug: creator.slug }]);
    });

    it.each(PRIVATE)('never returns %s, even when asked for it by name', async (field) => {
      const many = await list({ fields: `${field},slug`, filter: `slug||$eq||${creator.slug}` });
      expect(many.status).toBe(200);
      expect(many.body.data[0]).not.toHaveProperty(field);
      const one = await request(app.getHttpServer())
        .get(`/api/creators/${creator.id}`)
        .query({ fields: field })
        .expect(200);
      expect(one.body).not.toHaveProperty(field);
    });

    it('ignores joins outside the allow-list (no user email through a relation)', async () => {
      for (const query of [{ join: 'user' }, { join: 'user||email' }, { fields: 'user.email' }]) {
        const res = await list({ ...query, filter: `slug||$eq||${creator.slug}` }).expect(200);
        expect(JSON.stringify(res.body)).not.toContain('@test.local');
        expect(res.body.data[0]).not.toHaveProperty('user');
      }
    });

    it('never puts a private value anywhere in a response', async () => {
      const res = await list({ filter: `slug||$eq||${creator.slug}` }).expect(200);
      const one = await request(app.getHttpServer()).get(`/api/creators/${creator.id}`).expect(200);
      for (const body of [JSON.stringify(res.body), JSON.stringify(one.body)]) {
        expect(body).not.toContain('pa/avatars/secret.jpg');
        expect(body).not.toContain('acct');
      }
    });
  });

  describe('private columns cannot be probed', () => {
    it.each(PRIVATE)('rejects filter, or, s and sort on %s', async (field) => {
      await list({ filter: `${field}||$notnull` }).expect(400);
      await list({ or: `${field}||$isnull` }).expect(400);
      await list({ s: JSON.stringify({ [field]: { $notnull: true } }) }).expect(400);
      await list({
        s: JSON.stringify({ $or: [{ slug: 'x' }, { [field]: { $notnull: true } }] }),
      }).expect(400);
      await list({ s: JSON.stringify({ $and: [{ $or: [{ [field]: { $eq: 'x' } }] }] }) }).expect(
        400,
      );
      await list({ sort: `${field},ASC` }).expect(400);
    });

    it('rejects filters on fields of relations it does not join', async () => {
      await list({ filter: 'user.email||$cont||@' }).expect(400);
      await list({ sort: 'user.email,ASC' }).expect(400);
    });
  });

  describe('filter values are type-checked (400, never 500)', () => {
    it.each([
      ['id||$eq||nope'],
      ['id||$in||nope,also-nope'],
      ['id||$cont||abc'],
      ['createdAt||$eq||nope'],
      ['createdAt||$gte||yesterday'],
      ['createdAt||$between||2026-01-01'],
      ['createdAt||$gt||1700000000'],
      ['createdAt||$eq||2026-13-45'],
      ['stripeReady||$eq||maybe'],
      ['stripeReady||$eq||1'],
      ['stripeReady||$starts||t'],
      ['links||$cont||x'],
      ['links||$eq||[]'],
      ['slug||$contArr||x'],
      ['displayName||$eq||a\u0000b'],
    ])('%s', async (filter) => {
      const res = await list({ filter });
      expect(res.status).toBe(400);
      expect(res.body.message).toEqual(expect.any(String));
    });

    it('rejects the same bad values inside a JSON search', async () => {
      for (const s of [
        { id: 'nope' },
        { id: { $in: ['nope'] } },
        { createdAt: { $gte: 'yesterday' } },
        { stripeReady: 'maybe' },
        { links: { $cont: 'x' } },
        { $or: [{ slug: 'x' }, { id: { $eq: 'nope' } }] },
        { slug: { $in: [] } },
        { slug: { $eq: { nested: true } } },
        { slug: { $nope: 'x' } },
      ]) {
        const res = await list({ s: JSON.stringify(s) });
        expect(res.status, JSON.stringify(s)).toBe(400);
      }
    });

    it('caps $in lists at 100 values', async () => {
      const ids = Array.from({ length: 101 }, () => creator.id).join(',');
      await list({ filter: `id||$in||${ids}` }).expect(400);
      const ok = Array.from({ length: 100 }, () => creator.id).join(',');
      const res = await list({ filter: `id||$in||${ok}` }).expect(200);
      expect(res.body.total).toBe(1);
    });

    it('accepts well-formed values of every type', async () => {
      const ok = async (query: Record<string, unknown>, total: number) => {
        const res = await list({
          ...query,
          filter: [`slug||$starts||${tag}`, ...[query.filter ?? []].flat()],
        });
        expect(res.status, JSON.stringify(query)).toBe(200);
        expect(res.body.total, JSON.stringify(query)).toBe(total);
      };
      await ok({ filter: `id||$eq||${creator.id}` }, 1);
      await ok({ filter: `id||$in||${creator.id},00000000-0000-0000-0000-000000000000` }, 1);
      await ok({ filter: 'stripeReady||$eq||false' }, 1);
      await ok({ filter: 'createdAt||$gte||2000-01-01' }, 2);
      await ok({ filter: 'createdAt||$between||2000-01-01T00:00:00Z,2999-12-31T23:59:59.999Z' }, 2);
      await ok({ filter: 'createdAt||$lt||2000-01-01T00:00:00+02:00' }, 0);
      await ok({ filter: 'displayName||$contL||ADA' }, 1);
      await ok({ filter: 'links||$notnull' }, 2);
      await ok({ filter: 'bio||$isnull' }, 2);
      await ok({ filter: `displayName||$eqL||${tag.toUpperCase()} ADA` }, 1);
      await ok({ filter: `displayName||$inL||${tag.toUpperCase()} BO,nobody` }, 1);
      // `s` replaces filter/or entirely (library behaviour), so these carry the tag themselves.
      const s = async (search: object, total: number) => {
        const res = await list({ s: JSON.stringify(search) });
        expect(res.status, JSON.stringify(search)).toBe(200);
        expect(res.body.total, JSON.stringify(search)).toBe(total);
      };
      await s({ $or: [{ slug: `${tag}a` }, { slug: `${tag}b` }] }, 2);
      await s({ slug: { $starts: tag }, bio: null }, 2);
      await s({ slug: { $starts: tag }, stripeReady: true, id: { $in: [creator.id] } }, 1);
    });

    it('treats injection attempts as plain values', async () => {
      for (const value of [
        "' OR 1=1--",
        `${tag}a' OR '1'='1`,
        '%',
        '_',
        '\\',
        `${tag}a"; DROP TABLE creators; --`,
      ]) {
        const res = await list({ filter: `slug||$eq||${value}` }).expect(200);
        expect(res.body.total, value).toBe(0);
      }
      // LIKE wildcards are literal: `%` and `_` match only themselves.
      for (const filter of [
        'displayName||$cont||%',
        'displayName||$cont||_',
        'displayName||$contL||%',
      ]) {
        const res = await list({ filter: [`slug||$starts||${tag}`, filter] }).expect(200);
        expect(res.body.total, filter).toBe(0);
      }
      const odd = await makeCreator(db, { slug: `${tag}z`, displayName: `${tag} 100%_off\\` });
      for (const filter of ['displayName||$cont||100%_off\\', 'displayName||$ends||%_off\\']) {
        const res = await list({ filter: [`slug||$starts||${tag}`, filter] }).expect(200);
        expect(
          res.body.data.map((c: { id: string }) => c.id),
          filter,
        ).toEqual([odd.id]);
      }
      await db.query(`DELETE FROM creators WHERE id = $1`, [odd.id]);
      const [{ count }] = await db.query(`SELECT count(*)::int AS count FROM creators`);
      expect(count).toBeGreaterThan(0);
    });
  });

  describe('paging', () => {
    it('caps limit at 100', async () => {
      const [{ count }] = await db.query(
        `SELECT count(*)::int AS count FROM creators WHERE deleted_at IS NULL`,
      );
      for (let i = count; i < 101; i++) await makeCreator(db, { slug: uniq('p') });
      const res = await list({ limit: 1000, fields: 'slug' }).expect(200);
      expect(res.body.data).toHaveLength(100);
      expect(res.body.count).toBe(100);
      expect(res.body.pageCount).toBe(Math.ceil(res.body.total / 100));
    });

    it('defaults to 25 rows and answers the paginated shape', async () => {
      const res = await list({}).expect(200);
      expect(Object.keys(res.body).sort()).toEqual(['count', 'data', 'page', 'pageCount', 'total']);
      expect(res.body.data.length).toBeLessThanOrEqual(25);
    });

    it.each([
      [{ limit: -1 }],
      [{ offset: -5 }],
      [{ page: -1 }],
      [{ limit: 'abc' }],
      [{ limit: 1.5 }],
      [{ offset: '1e3x' }],
    ])('rejects %j', async (query) => {
      await list(query).expect(400);
    });

    it('answers an empty page past the end', async () => {
      const res = await list({ page: 99_999_999, limit: 10 }).expect(200);
      expect(res.body.data).toEqual([]);
    });
  });

  describe('soft-deleted rows', () => {
    it('are never listed, and include_deleted is refused', async () => {
      const res = await list({ filter: `slug||$eq||${deleted.slug}` }).expect(200);
      expect(res.body.total).toBe(0);
      await list({ filter: `slug||$eq||${deleted.slug}`, include_deleted: 1 }).expect(400);
      await request(app.getHttpServer())
        .get(`/api/creators/${deleted.id}`)
        .query({ include_deleted: 1 })
        .expect(400);
    });

    it('are a 404 by id', async () => {
      await request(app.getHttpServer()).get(`/api/creators/${deleted.id}`).expect(404);
    });
  });

  describe('routes', () => {
    it('is read-only', async () => {
      const server = app.getHttpServer();
      await request(server).post('/api/creators').send({ displayName: 'X' }).expect(404);
      await request(server).post('/api/creators/bulk').send({ bulk: [] }).expect(404);
      await request(server).patch(`/api/creators/${creator.id}`).send({ slug: 'x' }).expect(404);
      await request(server).put(`/api/creators/${creator.id}`).send({ slug: 'x' }).expect(404);
      await request(server).delete(`/api/creators/${creator.id}`).expect(404);
      const after = await request(server).get(`/api/creators/${creator.id}`).expect(200);
      expect(after.body.slug).toBe(creator.slug);
    });

    it('rejects a malformed id or unknown id', async () => {
      const server = app.getHttpServer();
      await request(server).get('/api/creators/not-a-uuid').expect(400);
      await request(server).get('/api/creators/00000000-0000-0000-0000-000000000000').expect(404);
    });
  });
});
