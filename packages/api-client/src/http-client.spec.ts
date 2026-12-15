import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiError, HttpClient } from './http-client';

// A tiny API: /data needs a valid session, /auth/refresh renews it when allowed.
let server: Server;
let baseUrl = '';
let sessionValid = false;
let refreshAllowed = true;
const hits: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url === '/auth/refresh') {
      if (!refreshAllowed) return send(401, { message: 'expired' });
      sessionValid = true;
      return send(200, { ok: true });
    }
    if (req.url === '/auth/me' || req.url === '/data') {
      return sessionValid ? send(200, { ok: true }) : send(401, { message: 'Unauthorized' });
    }
    send(404, {});
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  sessionValid = false;
  refreshAllowed = true;
  hits.length = 0;
});

describe('HttpClient session refresh', () => {
  it('refreshes once on 401 and retries the request', async () => {
    const client = new HttpClient({ baseUrl, refreshPath: '/auth/refresh' });
    await expect(client.get('/data')).resolves.toEqual({ ok: true });
    expect(hits).toEqual(['GET /data', 'POST /auth/refresh', 'GET /data']);
  });

  it('shares one refresh between requests that fail together', async () => {
    const client = new HttpClient({ baseUrl, refreshPath: '/auth/refresh' });
    await Promise.all([client.get('/data'), client.get('/data'), client.get('/data')]);
    expect(hits.filter((h) => h === 'POST /auth/refresh')).toHaveLength(1);
  });

  it('surfaces the original 401 when the refresh fails', async () => {
    refreshAllowed = false;
    const client = new HttpClient({ baseUrl, refreshPath: '/auth/refresh' });
    const error = await client.get('/data').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
    expect(hits).toEqual(['GET /data', 'POST /auth/refresh']);
  });

  it('never refreshes for excluded paths or without a refresh path', async () => {
    const withPath = new HttpClient({
      baseUrl,
      refreshPath: '/auth/refresh',
      noRefreshPaths: ['/auth/me'],
    });
    await expect(withPath.get('/auth/me')).rejects.toBeInstanceOf(ApiError);
    const without = new HttpClient({ baseUrl });
    await expect(without.get('/data')).rejects.toBeInstanceOf(ApiError);
    expect(hits).toEqual(['GET /auth/me', 'GET /data']);
  });

  it('refreshes guarded /auth/ requests such as /auth/me', async () => {
    const client = new HttpClient({ baseUrl, refreshPath: '/auth/refresh' });
    await client.get('/auth/me');
    expect(hits).toEqual(['GET /auth/me', 'POST /auth/refresh', 'GET /auth/me']);
  });
});
