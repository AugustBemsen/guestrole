import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { ProjectStatus, SpotState } from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StorageService } from '../src/modules/storage/storage.service';
import {
  accessTokenFor,
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
} from './fixtures';

/**
 * GR-54 QA sweep: every route the app serves, called the ways an attacker would. A new route is covered the
 * moment it is added. Each finding lists method, path and answer, so a failure says exactly where to look.
 *
 * - no credentials: only the public routes below may answer 2xx, and nothing may answer 5xx;
 * - another creator's token on this creator's resources: never 2xx, never 5xx;
 * - junk path params (SQL, NUL, traversal, 3 KB, emoji) and junk bodies (arrays, scalars, broken JSON,
 *   prototype pollution, 3000-deep nesting, 2 MB strings, 1e400, wrong types): never 5xx.
 *
 * Payments are not configured in e2e, so `503 stripe_not_configured` is the one 5xx allowed.
 */

/** Routes anyone may call without signing in. Add a route here only on purpose. */
const PUBLIC_ROUTES = new Set([
  'GET /api/creators',
  'GET /api/creators/:id',
  'GET /api/health',
  'GET /api/health/jobs',
  'GET /api/health/version',
  // Policy versions and the support address for the footer (GR-33).
  'GET /api/legal',
  'GET /api/public/creators/:slug',
  // Signing out with no session is a harmless no-op.
  'POST /api/auth/logout',
  'DELETE /api/admin/session',
]);

type Route = [method: string, path: string];
type Res = { status: number; body: unknown };

describe('route sweep (GR-54)', () => {
  let app: INestApplication;
  let db: DataSource;
  let routes: Route[];
  let ids: Record<string, string>;
  let creatorA: Awaited<ReturnType<typeof makeCreator>>;
  let creatorB: Awaited<ReturnType<typeof makeCreator>>;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    await app.get(StorageService).ensureBuckets();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const express: any = app.getHttpAdapter().getInstance();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    routes = (express.router ?? express._router).stack
      .filter((layer: { route?: unknown }) => layer.route)
      .flatMap((layer: { route: { path: string; methods: Record<string, boolean> } }) =>
        Object.keys(layer.route.methods).map((m): Route => [m, layer.route.path]),
      );

    creatorA = await makeCreator(db);
    creatorB = await makeCreator(db);
    const project = await makeProject(db, creatorA.id, { status: ProjectStatus.CastingOpen });
    const role = await makeRole(db, project.id, { totalSpots: 2 });
    const spot = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id, spotNumber: 1 });
    const participant = await makeCompleteParticipant(db, role);
    const order = await occupySpot(db, role, spot, SpotState.Sold);
    await db.getRepository(Participant).update(participant.id, { orderId: order.id });
    const [{ id: materialId }] = await db.query<{ id: string }[]>(
      `SELECT id FROM materials WHERE participant_id = $1 LIMIT 1`,
      [participant.id],
    );
    ids = {
      projectId: project.id,
      roleId: role.id,
      materialId,
      participantId: participant.id,
      id: order.id,
      updateId: '00000000-0000-4000-8000-000000000001',
      exportId: '00000000-0000-4000-8000-000000000002',
      requestId: '00000000-0000-4000-8000-000000000003',
      slug: creatorA.slug!,
      shortId: 'AAAAAAAA',
      token: 'not-a-real-token',
    };
  });
  afterAll(() => app.close());

  const fill = (path: string, over: Record<string, string> = {}) =>
    path.replace(/:(\w+)/g, (_, k: string) => encodeURIComponent(over[k] ?? ids[k] ?? 'x'));

  async function call(
    method: string,
    url: string,
    opts: { token?: string; body?: unknown; raw?: string } = {},
  ): Promise<Res> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let req = (request(app.getHttpServer()) as any)[method](url);
    if (opts.token) req = req.set('Authorization', `Bearer ${opts.token}`);
    if (opts.raw !== undefined) req = req.set('Content-Type', 'application/json').send(opts.raw);
    else if (opts.body !== undefined) req = req.send(opts.body);
    return req;
  }

  const isAllowed5xx = (res: Res) =>
    res.status === 503 &&
    (res.body as { error?: string } | null)?.error === 'stripe_not_configured';
  const serverError = (res: Res) => res.status >= 500 && !isAllowed5xx(res);
  const finding = (label: string, [m, p]: Route, res: Res) =>
    `${label} ${m.toUpperCase()} ${p} -> ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`;

  it('finds the whole API', () => {
    expect(routes.length).toBeGreaterThan(100);
    for (const r of PUBLIC_ROUTES) {
      const [m, p] = r.split(' ');
      expect(routes, `${r} is listed as public but not served`).toContainEqual([
        m.toLowerCase(),
        p,
      ]);
    }
  });

  it('answers 2xx without credentials only on public routes, and never 5xx', async () => {
    const findings: string[] = [];
    for (const route of routes) {
      const res = await call(route[0], fill(route[1]));
      const key = `${route[0].toUpperCase()} ${route[1]}`;
      if (serverError(res)) findings.push(finding('5xx', route, res));
      else if (res.status < 300 && !PUBLIC_ROUTES.has(key))
        findings.push(finding('open', route, res));
    }
    expect(findings).toEqual([]);
  });

  it("never lets another creator read or change this creator's resources", async () => {
    const token = await accessTokenFor(app, creatorB);
    const findings: string[] = [];
    let checked = 0;
    for (const route of routes) {
      if (!/:(projectId|roleId|materialId|participantId)\b/.test(route[1])) continue;
      if (route[1].startsWith('/api/admin')) continue; // B is not an admin: covered by admin.e2e-spec
      checked += 1;
      const res = await call(route[0], fill(route[1]), { token, body: {} });
      if (res.status < 300 || serverError(res)) findings.push(finding('cross', route, res));
    }
    expect(checked).toBeGreaterThan(20);
    expect(findings).toEqual([]);
  });

  it('never fails with 5xx on junk path params', async () => {
    const token = await accessTokenFor(app, creatorB);
    const junk = ['nope', '0', '-1', 'x'.repeat(3000), '\u0000', '../..', '%', "' OR 1=1--", '😀'];
    const findings: string[] = [];
    for (const route of routes) {
      if (!route[1].includes(':')) continue;
      for (const j of junk) {
        const over = Object.fromEntries([...route[1].matchAll(/:(\w+)/g)].map((x) => [x[1], j]));
        const res = await call(route[0], fill(route[1], over), { token, body: {} });
        if (serverError(res)) findings.push(finding(`param[${j.slice(0, 8)}]`, route, res));
      }
    }
    expect(findings).toEqual([]);
  });

  it('never fails with 5xx on junk bodies', async () => {
    let deep: Record<string, unknown> = {};
    const root = deep;
    for (let i = 0; i < 3000; i += 1) deep = deep.a = {};
    const bodies: [string, { body?: unknown; raw?: string }][] = [
      ['array', { body: [1, 2] }],
      ['null', { raw: 'null' }],
      ['string', { raw: '"x"' }],
      ['number', { raw: '42' }],
      ['broken', { raw: '{"a":' }],
      ['proto', { raw: '{"__proto__":{"isAdmin":true},"constructor":{"prototype":{"x":1}}}' }],
      ['deep', { body: root }],
      ['huge', { body: { email: 'a'.repeat(2_000_000) } }],
      ['inf', { raw: '{"priceCents":1e400,"totalSpots":1e400,"count":-1e400}' }],
      [
        'types',
        {
          body: {
            email: 1,
            password: [],
            name: {},
            slot: true,
            priceCents: '10',
            closesAt: 'x',
            url: 5,
          },
        },
      ],
    ];
    const findings: string[] = [];
    for (const route of routes) {
      if (route[0] === 'get' || route[0] === 'delete') continue;
      // A fresh token per route: a junk body must not be able to end the session for the next one.
      const token = await accessTokenFor(app, creatorB);
      for (const [name, opts] of bodies) {
        const res = await call(route[0], fill(route[1]), { token, ...opts });
        if (serverError(res)) findings.push(finding(`body[${name}]`, route, res));
      }
    }
    expect(findings).toEqual([]);
    // Prototype pollution did not stick.
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
  });
});
