import 'reflect-metadata';
import '../src/common/crud.setup';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createApp } from '../src/app';
import { makeCreator, uniq } from './fixtures';

// Needs a migrated Postgres (pnpm db:up && pnpm db:migrate, or the CI service).
// Rows get run-unique values so the test never touches your local data.
describe('API (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
  });

  afterAll(() => app.close());

  it('GET /api/health reports the database up', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  it('lists public creators with field selection and hides private columns', async () => {
    const server = app.getHttpServer();
    const slug = uniq('c');
    const creator = await makeCreator(db, { slug, stripeAccountId: uniq('acct') });

    const res = await request(server)
      .get('/api/creators')
      .query({ fields: 'slug', filter: [`slug||$eq||${slug}`] })
      .expect(200);
    expect(res.body.total).toBe(1);
    expect(res.body.data[0]).toEqual({ id: creator.id, slug });

    const one = await request(server).get(`/api/creators/${creator.id}`).expect(200);
    expect(one.body).not.toHaveProperty('stripeAccountId');
    expect(one.body).not.toHaveProperty('userId');
    expect(one.body).not.toHaveProperty('avatarKey');

    // Private columns can't be selected or filtered on.
    const fields = await request(server)
      .get(`/api/creators/${creator.id}`)
      .query({ fields: 'stripeAccountId' })
      .expect(200);
    expect(fields.body).not.toHaveProperty('stripeAccountId');
    await request(server)
      .get('/api/creators')
      .query({ filter: `stripeAccountId||$eq||${creator.stripeAccountId}` })
      .expect(400);

    // Read-only resource: no write routes.
    await request(server).post('/api/creators').send({ displayName: 'X' }).expect(404);
    await request(server).delete(`/api/creators/${creator.id}`).expect(404);
  });
});
