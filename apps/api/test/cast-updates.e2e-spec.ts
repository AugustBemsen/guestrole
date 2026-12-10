import 'reflect-metadata';
import '../src/common/crud.setup';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  GiftClaimStatus,
  MaterialsStatus,
  PaymentStatus,
  ProjectStatus,
  SpotState,
  UPDATE_BODY_MAX_LENGTH,
  UPDATE_DELIVERY_MAX_ATTEMPTS,
  UpdateDeliveryStatus,
  UpdateStatus,
} from '@guestrole/shared';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { EmailProvider, EmailProviderError } from '../src/modules/emails/email.provider';
import { EmailEvent } from '../src/modules/emails/entities/email-event.entity';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { Gift } from '../src/modules/gifts/entities/gift.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { CastLinkService } from '../src/modules/participant-access/cast-link.service';
import { Project } from '../src/modules/projects/entities/project.entity';
import type { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { UpdateDelivery } from '../src/modules/updates/entities/update-delivery.entity';
import { ProjectUpdate } from '../src/modules/updates/entities/update.entity';
import { UpdateDeliveryJob } from '../src/modules/updates/update-delivery.job';
import {
  accessTokenFor,
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
  uniq,
} from './fixtures';

// GR-22: private cast updates (C12), P05/P06 and the /u/{token} media viewer.
describe('cast updates (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let provider: PreviewEmailProvider;
  let jpeg: Buffer;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    provider = app.get(EmailProvider) as PreviewEmailProvider;
    jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#c63' } })
      .jpeg()
      .toBuffer();
  });
  afterAll(() => app.close());
  const server = () => app.getHttpServer();
  const job = () => app.get(UpdateDeliveryJob);
  const mailsFor = (updateId: string) =>
    provider.outbox.filter((m) => m.idempotencyKey.startsWith(`update:${updateId}:`));

  /** A fan on a spot. `paid: false` leaves the order pending; a gift is claimed unless `claimed: false`. */
  async function fan(
    role: Role,
    spotNumber: number,
    opts: { paid?: boolean; gift?: boolean; claimed?: boolean } = {},
  ) {
    const spot = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id, spotNumber });
    const email = `${uniq('fan')}@test.local`;
    const participant = await makeCompleteParticipant(db, role, email);
    const order = await occupySpot(
      db,
      role,
      spot,
      opts.paid === false ? SpotState.Reserved : SpotState.Sold,
    );
    await db
      .getRepository(Order)
      .update(order.id, { participantId: participant.id, buyerEmail: email, isGift: !!opts.gift });
    await db.getRepository(Participant).update(participant.id, { orderId: order.id });
    if (opts.gift) {
      await db.getRepository(Gift).insert({
        orderId: order.id,
        claimStatus: opts.claimed === false ? GiftClaimStatus.Unclaimed : GiftClaimStatus.Claimed,
      });
      // A claimed recipient joins the cast once they submit consent and photos (GR-30).
      if (opts.claimed !== false) {
        await db
          .getRepository(Participant)
          .update(participant.id, { materialsStatus: MaterialsStatus.Submitted });
      }
    }
    const token = (await app.get(CastLinkService).issue(participant.id)).token;
    return { participant, order, email, token, spotNumber };
  }

  /** Villain: #1 paid, #2 claimed gift, #3 unpaid. Driver: #1 paid, #2 unclaimed gift. */
  async function setup() {
    const creator = await makeCreator(db);
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.InProduction,
      title: `Heist ${uniq()}`,
    });
    const villain = await makeRole(db, project.id, { name: 'Secret Villain', totalSpots: 3 });
    const driver = await makeRole(db, project.id, { name: 'Getaway Driver', totalSpots: 2 });
    const v1 = await fan(villain, 1);
    const v2 = await fan(villain, 2, { gift: true });
    const v3 = await fan(villain, 3, { paid: false });
    const d1 = await fan(driver, 1);
    const d2 = await fan(driver, 2, { gift: true, claimed: false });
    const base = `/api/projects/${project.id}/updates`;
    return { creator, auth, project, villain, driver, v1, v2, v3, d1, d2, base };
  }

  const send = (s: { auth: string; base: string }, body: Record<string, unknown>) =>
    request(server())
      .post(s.base)
      .set('Authorization', s.auth)
      .send({ idempotencyKey: randomUUID(), body: 'We wrapped the warehouse scene!', ...body });

  it('audience picker: roles and spots of the paid cast only, no names or emails', async () => {
    const s = await setup();
    const res = await request(server())
      .get(`${s.base}/audience`)
      .set('Authorization', s.auth)
      .expect(200);
    expect(res.body.total).toBe(3);
    expect(res.body.hasGiftRecipients).toBe(true);
    expect(res.body.roles).toEqual([
      {
        roleId: s.villain.id,
        name: 'Secret Villain',
        spots: [
          { spotNumber: 1, label: 'Secret Villain #1', isGift: false },
          { spotNumber: 2, label: 'Secret Villain #2', isGift: true },
        ],
      },
      {
        roleId: s.driver.id,
        name: 'Getaway Driver',
        spots: [{ spotNumber: 1, label: 'Getaway Driver #1', isGift: false }],
      },
    ]);
    const json = JSON.stringify(res.body);
    expect(json).not.toMatch(/@|Test Fan/);
  });

  it('selected spots reach only those fans, with P06 and the cast link; history shows the summary', async () => {
    const s = await setup();
    const created = await send(s, {
      audience: { type: 'selected', roles: [{ roleId: s.villain.id, spots: [1] }] },
    }).expect(201);
    expect(created.body.upload).toBeNull();
    const id = created.body.update.id as string;
    expect(created.body.update).toMatchObject({
      status: 'sending',
      recipientCount: 1,
      audienceLabel: 'Secret Villain #1',
    });

    expect(await job().runOnce({ updateIds: [id] })).toEqual({ claimed: 1, sent: 1 });
    const mails = mailsFor(id);
    expect(mails.map((m) => m.to)).toEqual([s.v1.email]);
    expect(mails[0].template).toBe('P06');
    expect(mails[0].subject).toMatch(/A personal update from/);
    expect(mails[0].text).toMatch(/\/cast\//);
    expect(mails[0].text).toMatch(/We wrapped the warehouse scene!/);
    expect(mails[0].text).not.toMatch(/log in|sign in|account/i);
    expect(
      await db
        .getRepository(EmailEvent)
        .countBy({ idempotencyKey: `update:${id}:${s.v1.participant.id}` }),
    ).toBe(1);

    const history = await request(server()).get(s.base).set('Authorization', s.auth).expect(200);
    expect(history.body).toHaveLength(1);
    expect(history.body[0]).toMatchObject({
      id,
      status: 'sent',
      recipientCount: 1,
      deliveries: { pending: 0, sent: 1, failed: 0, skipped: 0 },
      media: null,
    });
    // The fan sees it on their casting page.
    const details = await request(server()).get(`/api/cast/${s.v1.token}`).expect(200);
    expect(details.body.updates).toEqual([
      expect.objectContaining({ id, body: 'We wrapped the warehouse scene!', mediaKind: null }),
    ]);
    const other = await request(server()).get(`/api/cast/${s.d1.token}`).expect(200);
    expect(other.body.updates).toEqual([]);
  });

  it('all cast: mystery confirmation required; unpaid and unclaimed gifts never receive; P05 hides the role', async () => {
    const s = await setup();
    const refused = await send(s, { audience: { type: 'all' } }).expect(422);
    expect(refused.body.error).toBe('mystery_confirmation_required');
    expect(await db.getRepository(ProjectUpdate).countBy({ projectId: s.project.id })).toBe(0);

    const created = await send(s, { audience: { type: 'all' }, mysteryConfirmed: true }).expect(
      201,
    );
    const id = created.body.update.id as string;
    expect(created.body.update.recipientCount).toBe(3);
    await job().runOnce({ updateIds: [id] });
    const mails = mailsFor(id);
    expect(mails.map((m) => m.to).sort()).toEqual([s.v1.email, s.v2.email, s.d1.email].sort());
    expect(mails.every((m) => m.template === 'P05')).toBe(true);
    // A claimed gift whose participant row has no email yet is reached at the gift's recipient address.
    const giftless = await send(s, {
      audience: { type: 'selected', roles: [{ roleId: s.villain.id, spots: [2] }] },
      mysteryConfirmed: true,
    }).expect(201);
    await db.getRepository(Participant).update(s.v2.participant.id, { email: null });
    await db
      .getRepository(Gift)
      .update({ orderId: s.v2.order.id }, { recipientEmail: 'recipient@test.local' });
    await job().runOnce({ updateIds: [giftless.body.update.id] });
    expect(mailsFor(giftless.body.update.id).map((m) => m.to)).toEqual(['recipient@test.local']);
    for (const m of mails) {
      expect(m.text).not.toMatch(/Secret Villain|Getaway Driver/);
      expect(m.html).not.toMatch(/Secret Villain|Getaway Driver/);
    }
  });

  it('a double click (same idempotency key) creates one update and sends once', async () => {
    const s = await setup();
    const key = randomUUID();
    const audience = { type: 'selected', roles: [{ roleId: s.driver.id }] };
    const [a, b] = await Promise.all([
      send(s, { idempotencyKey: key, audience }),
      send(s, { idempotencyKey: key, audience }),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.update.id).toBe(b.body.update.id);
    expect(await db.getRepository(ProjectUpdate).countBy({ projectId: s.project.id })).toBe(1);
    expect(await db.getRepository(UpdateDelivery).countBy({ updateId: a.body.update.id })).toBe(1);
    await job().runOnce({ updateIds: [a.body.update.id] });
    await job().runOnce({ updateIds: [a.body.update.id] });
    expect(mailsFor(a.body.update.id)).toHaveLength(1);
  });

  it('media: signed upload, sniffed on confirm, /u/{token} viewer, cast page link; wrong files refused', async () => {
    const s = await setup();
    const mediaKey = randomUUID();
    const created = await send(s, {
      idempotencyKey: mediaKey,
      audience: { type: 'selected', roles: [{ roleId: s.villain.id, spots: [1] }] },
      media: { mime: 'image/jpeg', sizeBytes: jpeg.length },
    }).expect(201);
    const id = created.body.update.id as string;
    expect(created.body.update.status).toBe('awaiting_media');
    // Replaying the click (lost response) gives the same update and a fresh upload URL.
    const replay = await send(s, {
      idempotencyKey: mediaKey,
      audience: { type: 'selected', roles: [{ roleId: s.villain.id, spots: [1] }] },
      media: { mime: 'image/jpeg', sizeBytes: jpeg.length },
    }).expect(201);
    expect(replay.body.update.id).toBe(id);
    expect(replay.body.upload.url).toEqual(expect.any(String));
    // Nothing is sent before the media is confirmed, and it isn't in the history yet.
    expect(await db.getRepository(UpdateDelivery).countBy({ updateId: id })).toBe(0);
    expect((await request(server()).get(s.base).set('Authorization', s.auth)).body).toEqual([]);
    const put = await fetch(created.body.upload.url, {
      method: 'PUT',
      headers: created.body.upload.headers,
      body: new Uint8Array(jpeg),
    });
    expect(put.status).toBe(200);
    const confirmed = await request(server())
      .post(`${s.base}/${id}/media/confirm`)
      .set('Authorization', s.auth)
      .send({})
      .expect(200);
    expect(confirmed.body).toMatchObject({
      status: 'sending',
      media: { kind: 'image', mime: 'image/jpeg' },
    });

    await job().runOnce({ updateIds: [id] });
    const [mail] = mailsFor(id);
    expect(mail.text).toMatch(/View private media/);
    const token = /\/u\/([\w-]+)/.exec(mail.text)![1];
    const view = await request(server()).get(`/api/u/${token}`).expect(200);
    expect(view.body).toMatchObject({
      body: 'We wrapped the warehouse scene!',
      media: { kind: 'image' },
    });
    expect(JSON.stringify(view.body)).not.toMatch(/Secret Villain/);
    const file = await fetch(view.body.media.url);
    expect(Buffer.from(await file.arrayBuffer()).equals(jpeg)).toBe(true);
    await request(server()).get('/api/u/not-a-token').expect(401);

    // Cast page: the fan who got it can open the media; another fan can't.
    const details = await request(server()).get(`/api/cast/${s.v1.token}`).expect(200);
    expect(details.body.updates[0].mediaKind).toBe('image');
    await request(server()).get(`/api/cast/${s.v1.token}/updates/${id}/media`).expect(200);
    await request(server()).get(`/api/cast/${s.d1.token}/updates/${id}/media`).expect(404);
    // The creator previews it.
    await request(server()).get(`${s.base}/${id}/media`).set('Authorization', s.auth).expect(200);

    // A refund ends access to the media link.
    await db.getRepository(Order).update(s.v1.order.id, { paymentStatus: PaymentStatus.Refunded });
    expect((await request(server()).get(`/api/u/${token}`).expect(403)).body.error).toBe(
      'not_cast',
    );

    // Declared a clip, uploaded a photo: deleted and refused.
    const clip = await send(s, {
      audience: { type: 'selected', roles: [{ roleId: s.driver.id }] },
      media: { mime: 'video/mp4', sizeBytes: jpeg.length },
    }).expect(201);
    await fetch(clip.body.upload.url, {
      method: 'PUT',
      headers: clip.body.upload.headers,
      body: new Uint8Array(jpeg),
    });
    const bad = await request(server())
      .post(`${s.base}/${clip.body.update.id}/media/confirm`)
      .set('Authorization', s.auth)
      .send({})
      .expect(422);
    expect(bad.body.error).toBe('file_type_mismatch');
    expect(await db.getRepository(ProjectUpdate).existsBy({ id: clip.body.update.id })).toBe(false);

    // Limits are checked up front.
    expect(
      (
        await send(s, {
          audience: { type: 'all' },
          mysteryConfirmed: true,
          media: { mime: 'image/gif', sizeBytes: 10 },
        }).expect(422)
      ).body.error,
    ).toBe('unsupported_media');
    expect(
      (
        await send(s, {
          audience: { type: 'all' },
          mysteryConfirmed: true,
          media: { mime: 'video/mp4', sizeBytes: 100 * 1024 * 1024 + 1 },
        }).expect(422)
      ).body.error,
    ).toBe('media_too_large');
  });

  it('a failed email is retried with backoff, once per key; after 5 attempts it fails for good', async () => {
    const s = await setup();
    const created = await send(s, {
      audience: { type: 'selected', roles: [{ roleId: s.driver.id }] },
    }).expect(201);
    const id = created.body.update.id as string;
    const spy = vi
      .spyOn(provider, 'send')
      .mockRejectedValueOnce(new EmailProviderError('Resend 422: bad', false));
    await job().runOnce({ updateIds: [id] });
    const delivery = await db.getRepository(UpdateDelivery).findOneByOrFail({ updateId: id });
    expect(delivery).toMatchObject({ status: UpdateDeliveryStatus.Pending, attempts: 1 });
    expect(delivery.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    // Not due yet.
    expect((await job().runOnce({ updateIds: [id] })).claimed).toBe(0);
    await job().runOnce({ updateIds: [id], now: new Date(Date.now() + 2 * 60_000) });
    spy.mockRestore();
    const after = await db.getRepository(UpdateDelivery).findOneByOrFail({ updateId: id });
    expect(after).toMatchObject({ status: UpdateDeliveryStatus.Sent, attempts: 2 });
    const events = await db
      .getRepository(EmailEvent)
      .findBy({ idempotencyKey: `update:${id}:${s.d1.participant.id}` });
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe('sent');
    expect(mailsFor(id)).toHaveLength(1);

    // Always failing: gives up after the last attempt and the update still completes.
    const second = await send(s, {
      audience: { type: 'selected', roles: [{ roleId: s.driver.id }] },
    }).expect(201);
    const always = vi
      .spyOn(provider, 'send')
      .mockRejectedValue(new EmailProviderError('Resend 422: bad', false));
    let now = Date.now();
    for (let i = 0; i < UPDATE_DELIVERY_MAX_ATTEMPTS; i++) {
      await job().runOnce({ updateIds: [second.body.update.id], now: new Date(now) });
      now += 2 * 3600_000;
    }
    always.mockRestore();
    expect(
      await db.getRepository(UpdateDelivery).findOneByOrFail({ updateId: second.body.update.id }),
    ).toMatchObject({
      status: UpdateDeliveryStatus.Failed,
      attempts: UPDATE_DELIVERY_MAX_ATTEMPTS,
    });
    expect(
      (await db.getRepository(ProjectUpdate).findOneByOrFail({ id: second.body.update.id })).status,
    ).toBe(UpdateStatus.Sent);
    const history = await request(server()).get(s.base).set('Authorization', s.auth).expect(200);
    expect(
      history.body.find((u: { id: string }) => u.id === second.body.update.id).deliveries,
    ).toMatchObject({ failed: 1 });
  });

  it('a fan refunded before the email goes out is skipped', async () => {
    const s = await setup();
    const created = await send(s, {
      audience: { type: 'selected', roles: [{ roleId: s.driver.id }] },
    }).expect(201);
    await db.getRepository(Order).update(s.d1.order.id, { needsRefund: true });
    await job().runOnce({ updateIds: [created.body.update.id] });
    expect(mailsFor(created.body.update.id)).toHaveLength(0);
    expect(
      await db.getRepository(UpdateDelivery).findOneByOrFail({ updateId: created.body.update.id }),
    ).toMatchObject({
      status: UpdateDeliveryStatus.Skipped,
    });
  });

  it('validates the message, the audience, the owner and the project state', async () => {
    const s = await setup();
    await send(s, {
      audience: { type: 'all' },
      mysteryConfirmed: true,
      body: 'x'.repeat(UPDATE_BODY_MAX_LENGTH + 1),
    }).expect(400);
    await send(s, { audience: { type: 'all' }, mysteryConfirmed: true, body: '   ' }).expect(400);
    await send(s, { audience: { type: 'selected', roles: [] } }).expect(400);
    await send(s, { audience: { type: 'all' }, mysteryConfirmed: 'yes' }).expect(400);
    expect(
      (
        await send(s, {
          audience: { type: 'selected', roles: [{ roleId: s.villain.id, spots: [3] }] },
        }).expect(422)
      ).body,
    ).toMatchObject({ error: 'unknown_spot', spotNumber: 3 });
    expect(
      (
        await send(s, { audience: { type: 'selected', roles: [{ roleId: randomUUID() }] } }).expect(
          422,
        )
      ).body.error,
    ).toBe('unknown_role');

    const stranger = await makeCreator(db);
    await request(server())
      .post(s.base)
      .set('Authorization', `Bearer ${await accessTokenFor(app, stranger)}`)
      .send({
        idempotencyKey: randomUUID(),
        body: 'Hi',
        audience: { type: 'all' },
        mysteryConfirmed: true,
      })
      .expect(404);

    await db.getRepository(Project).update(s.project.id, { status: ProjectStatus.Cancelled });
    expect(
      (await send(s, { audience: { type: 'all' }, mysteryConfirmed: true }).expect(409)).body.error,
    ).toBe('updates_locked');
  });

  it('removes updates whose media never arrived after a day', async () => {
    const s = await setup();
    const created = await send(s, {
      audience: { type: 'selected', roles: [{ roleId: s.driver.id }] },
      media: { mime: 'image/png', sizeBytes: 100 },
    }).expect(201);
    expect(
      await job().removeAbandoned(new Date(Date.now() + 2 * 24 * 3600_000)),
    ).toBeGreaterThanOrEqual(1);
    expect(await db.getRepository(ProjectUpdate).existsBy({ id: created.body.update.id })).toBe(
      false,
    );
  });
});
