import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  ActionTokenPurpose,
  PaymentStatus,
  ProjectStatus,
  RefundReason,
  SpotState,
} from '@guestrole/shared';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { ActionTokensService } from '../src/modules/auth/action-tokens.service';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Project } from '../src/modules/projects/entities/project.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StorageService } from '../src/modules/storage/storage.service';
import { makeCreator, makeProject, makeRole, occupySpot, uniq } from './fixtures';

// GR-37: casting pass PNG behind the order view token.
describe('casting pass (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let tokens: ActionTokensService;
  let storage: StorageService;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    tokens = app.get(ActionTokensService);
    storage = app.get(StorageService);
    await storage.ensureBuckets();
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();

  async function order(
    opts: {
      paymentStatus?: PaymentStatus;
      isGift?: boolean;
      roleName?: string;
      projectTitle?: string | null;
      creatorName?: string;
      spotNumber?: number;
    } = {},
  ) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      title: opts.projectTitle === undefined ? `Heist ${uniq()}` : opts.projectTitle,
    });
    const role = await makeRole(db, project.id, {
      totalSpots: 3,
      // The snapshot (what the pass shows) may hold more than the roles column takes.
      name: (opts.roleName ?? 'Night Porter').slice(0, 100),
    });
    const spot = await db
      .getRepository(Spot)
      .findOneByOrFail({ roleId: role.id, spotNumber: opts.spotNumber ?? 2 });
    const o = await occupySpot(db, role, spot, SpotState.Sold);
    await db.getRepository(Order).update(o.id, {
      paymentStatus: opts.paymentStatus ?? PaymentStatus.Paid,
      isGift: opts.isGift ?? false,
      roleSnapshot: {
        roleId: role.id,
        projectId: project.id,
        name: opts.roleName ?? 'Night Porter',
        typeLabel: null,
        description: null,
        promisedAppearance: null,
        priceCents: role.priceCents,
        currency: 'usd',
        projectTitle: project.title,
        creatorDisplayName: opts.creatorName ?? 'Ada Lovelace',
        releaseEstimate: null,
      },
    });
    const { token } = await tokens.issue(ActionTokenPurpose.OrderView, o.id, 3600);
    return { order: o, token, project, role };
  }

  const pass = (orderId: string, token?: string, extra = '') =>
    request(server())
      .get(
        `/api/orders/${orderId}/pass.png${token ? `?t=${encodeURIComponent(token)}${extra}` : ''}`,
      )
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });

  async function expectPng(body: Buffer) {
    expect(body.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    const meta = await sharp(body).metadata();
    expect([meta.width, meta.height]).toEqual([1080, 1350]);
  }

  it('renders a PNG for a paid personal order, inline or as a download', async () => {
    const o = await order();
    const res = await pass(o.order.id, o.token).expect(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toBe('private, max-age=300');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['content-disposition']).toMatch(
      /^inline; filename="casting-pass-[0-9A-F]{8}\.png"$/,
    );
    await expectPng(res.body as Buffer);

    const dl = await pass(o.order.id, o.token, '&download=1').expect(200);
    expect(dl.headers['content-disposition']).toMatch(/^attachment;/);
    // The header works as well as the query.
    await request(server())
      .get(`/api/orders/${o.order.id}/pass.png`)
      .set('X-Order-Token', o.token)
      .expect(200);
  });

  it('answers 404 for a missing, wrong, foreign, revoked or wrong-purpose token', async () => {
    const o = await order();
    const other = await order();
    const castLike = await tokens.issue(ActionTokenPurpose.ParticipantDraft, o.order.id, 3600);
    for (const token of [undefined, '', 'nope', 'x'.repeat(4000), other.token, castLike.token]) {
      const res = await pass(o.order.id, token);
      expect(res.status, String(token).slice(0, 20)).toBe(404);
    }
    // A token for this order on another order's URL.
    await pass(other.order.id, o.token).expect(404);
    // Unknown order and bad id.
    await pass('00000000-0000-4000-8000-000000000000', o.token).expect(404);
    await request(server()).get(`/api/orders/not-a-uuid/pass.png?t=${o.token}`).expect(400);
    // Revoked.
    await db.query(
      `UPDATE action_tokens SET revoked_at = now() WHERE subject_id = $1 AND purpose = $2`,
      [o.order.id, ActionTokenPurpose.OrderView],
    );
    await pass(o.order.id, o.token).expect(404);
  });

  it('refuses gifts and anything not paid with 409 and a reason', async () => {
    const cases: [Parameters<typeof order>[0], string][] = [
      [{ isGift: true }, 'gift'],
      [{ paymentStatus: PaymentStatus.Pending }, 'pending'],
      [{ paymentStatus: PaymentStatus.Refunded }, 'refunded'],
      [{ paymentStatus: PaymentStatus.Disputed }, 'disputed'],
      [{ paymentStatus: PaymentStatus.Failed }, 'failed'],
    ];
    for (const [opts, reason] of cases) {
      const o = await order(opts);
      const res = await request(server())
        .get(`/api/orders/${o.order.id}/pass.png`)
        .set('X-Order-Token', o.token)
        .expect(409);
      expect(res.body).toMatchObject({ error: 'pass_not_available', reason });
    }
    // Paid, but a refund is on its way (project cancelled).
    const o = await order();
    await db.query(
      `INSERT INTO refunds (order_id, amount_cents, currency, target_refunded_cents, reason)
       VALUES ($1, 100, 'usd', 100, $2)`,
      [o.order.id, RefundReason.ProjectCancelled],
    );
    const res = await request(server())
      .get(`/api/orders/${o.order.id}/pass.png`)
      .set('X-Order-Token', o.token)
      .expect(409);
    expect(res.body.reason).toBe('refunding');
  });

  it('shows the pass on F06 only when there is one', async () => {
    const paid = await order({ spotNumber: 3 });
    const status = await request(server())
      .get(`/api/orders/${paid.order.id}/status`)
      .set('X-Order-Token', paid.token)
      .expect(200);
    expect(status.body.pass).toEqual({
      imagePath: `/orders/${paid.order.id}/pass.png`,
      spotNumber: 3,
    });
    for (const opts of [{ isGift: true }, { paymentStatus: PaymentStatus.Pending }]) {
      const o = await order(opts);
      const res = await request(server())
        .get(`/api/orders/${o.order.id}/status`)
        .set('X-Order-Token', o.token)
        .expect(200);
      expect(res.body.pass).toBeNull();
    }
  });

  it('uses the project artwork, and still renders when it is broken or gone', async () => {
    const art = await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: '#c0392b' },
    })
      .jpeg()
      .toBuffer();
    const cases: [string, Buffer | null][] = [
      ['good', art],
      ['not an image', Buffer.from('<svg onload="alert(1)"></svg>')],
      ['truncated', art.subarray(0, 200)],
      ['missing', null],
    ];
    for (const [name, body] of cases) {
      const o = await order();
      const key = `pa/projects/${o.project.id}/${uniq('art')}.jpg`;
      if (body) await storage.put('public', key, body, 'image/jpeg');
      await db.getRepository(Project).update(o.project.id, { artworkKey: key });
      const res = await pass(o.order.id, o.token);
      expect(res.status, name).toBe(200);
      await expectPng(res.body as Buffer);
      if (name === 'good') {
        // The artwork band is red, not the brand block.
        const { data, info } = await sharp(res.body as Buffer)
          .extract({ left: 540, top: 400, width: 1, height: 1 })
          .raw()
          .toBuffer({ resolveWithObject: true });
        expect(info.channels).toBeGreaterThanOrEqual(3);
        expect(data[0]).toBeGreaterThan(150);
        expect(data[2]).toBeLessThan(100);
      }
    }
  });

  it('renders hostile and huge text quickly and without errors', async () => {
    const o = await order({
      roleName: `${'<b>'.repeat(50)}😀日本語مرحبا\u202e\u0007${'W'.repeat(20_000)}`,
      projectTitle: null,
      creatorName: '\u200b\u200b\u200b',
    });
    const started = Date.now();
    const res = await pass(o.order.id, o.token).expect(200);
    await expectPng(res.body as Buffer);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('serves concurrent requests', async () => {
    const o = await order();
    const answers = await Promise.all(Array.from({ length: 8 }, () => pass(o.order.id, o.token)));
    expect(answers.map((r) => r.status)).toEqual(Array(8).fill(200));
  });
});
