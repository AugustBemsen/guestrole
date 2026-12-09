import 'reflect-metadata';
import '../src/common/crud.setup';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp } from '../src/app';

// Needs a migrated Postgres (pnpm db:up && pnpm db:migrate, or the CI service).
// Rows get a run-unique handle so the test never touches your local data.
describe('API (e2e)', () => {
  let app: INestApplication;
  const run = Date.now().toString(36);

  beforeAll(async () => {
    app = await createApp();
    await app.init();
  });

  afterAll(() => app.close());

  it('GET /api/health reports the database up', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  it('creates, filters with field selection, and rejects bad input', async () => {
    const server = app.getHttpServer();
    const active = `t${run}-a`;
    const inactive = `t${run}-b`;
    await request(server)
      .post('/api/creators')
      .send({ displayName: 'A', handle: active })
      .expect(201);
    await request(server)
      .post('/api/creators')
      .send({ displayName: 'B', handle: inactive, isActive: false })
      .expect(201);

    const res = await request(server)
      .get('/api/creators')
      .query({ fields: 'handle', filter: [`handle||$starts||t${run}`, 'isActive||$eq||true'] })
      .expect(200);
    expect(res.body.total).toBe(1);
    expect(res.body.data[0]).toEqual({ id: expect.any(String), handle: active });

    // Unique handle -> 409, unknown/read-only fields -> 400
    await request(server)
      .post('/api/creators')
      .send({ displayName: 'C', handle: active })
      .expect(409);
    await request(server)
      .post('/api/creators')
      .send({ displayName: 'D', handle: `t${run}-d`, id: 'x' })
      .expect(400);

    // Soft delete hides the row from reads
    const id = res.body.data[0].id;
    await request(server).delete(`/api/creators/${id}`).expect(200);
    await request(server).get(`/api/creators/${id}`).expect(404);
  });
});
