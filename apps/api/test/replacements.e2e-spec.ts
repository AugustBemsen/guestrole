import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  GiftClaimStatus,
  MaterialAccessState,
  MaterialsStatus,
  ProjectStatus,
  REPLACEMENT_TTL_DAYS,
  ReplacementRequestStatus,
  SpotState,
} from '@guestrole/shared';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import { EmailProvider } from '../src/modules/emails/email.provider';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { DomainEvent } from '../src/modules/events/entities/domain-event.entity';
import { Gift } from '../src/modules/gifts/entities/gift.entity';
import { Material } from '../src/modules/materials/entities/material.entity';
import { ReplacementRequest } from '../src/modules/materials/entities/replacement-request.entity';
import { ReplacementsService } from '../src/modules/materials/replacements.service';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { CastLinkService } from '../src/modules/participant-access/cast-link.service';
import { Project } from '../src/modules/projects/entities/project.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import {
  accessTokenFor,
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
  uniq,
} from './fixtures';

// GR-21: replacement requests (CM02) and the fan's replacement flow on the cast page.
describe('replacement requests (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let outbox: PreviewEmailProvider['outbox'];
  let jpeg: Buffer;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
    jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#36c' } })
      .jpeg()
      .toBuffer();
  });
  afterAll(() => app.close());
  const server = () => app.getHttpServer();
  const sendOutbox = () => app.get(EmailOutboxJob).run(500);

  async function setup(opts: { gift?: boolean } = {}) {
    const creator = await makeCreator(db);
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.InProduction,
      title: `Heist ${uniq()}`,
    });
    const role = await makeRole(db, project.id, { name: 'Secret Villain', totalSpots: 2 });
    const spot = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id, spotNumber: 1 });
    const email = `${uniq('fan')}@test.local`;
    const participant = await makeCompleteParticipant(db, role, email);
    const order = await occupySpot(db, role, spot, SpotState.Sold);
    await db
      .getRepository(Order)
      .update(order.id, { participantId: participant.id, buyerEmail: email, isGift: !!opts.gift });
    await db
      .getRepository(Participant)
      .update(participant.id, { orderId: order.id, materialsStatus: MaterialsStatus.Submitted });
    if (opts.gift)
      await db
        .getRepository(Gift)
        .insert({ orderId: order.id, claimStatus: GiftClaimStatus.Claimed });
    // The fan gave only the selfie and the left profile.
    await db.getRepository(Material).delete({ participantId: participant.id, slot: 'photo_right' });
    await db
      .getRepository(Material)
      .update({ participantId: participant.id }, { accessState: MaterialAccessState.Available });
    const token = (await app.get(CastLinkService).issue(participant.id)).token;
    const base = `/api/projects/${project.id}/materials/cast/${participant.id}/replacements`;
    return { creator, auth, project, role, participant, email, token, base };
  }

  async function upload(token: string, slot: string, requestId?: string) {
    const res = await request(server())
      .post(`/api/cast/${token}/materials/upload-url`)
      .send({
        slot,
        mime: 'image/jpeg',
        sizeBytes: jpeg.length,
        ...(requestId ? { requestId } : {}),
      });
    if (res.status !== 201) return res;
    const put = await fetch(res.body.upload.url, {
      method: 'PUT',
      headers: res.body.upload.headers,
      body: new Uint8Array(jpeg),
    });
    expect(put.status).toBe(200);
    await request(server())
      .post(`/api/cast/${token}/materials/confirm`)
      .send({ materialId: res.body.materialId })
      .expect(200);
    return res;
  }

  it('CM02: creates one open request with the slots and reason; a second is refused', async () => {
    const s = await setup();
    const res = await request(server())
      .post(s.base)
      .set('Authorization', s.auth)
      .send({
        slots: ['photo_selfie', 'photo_right', 'photo_selfie'],
        reason: '  Too dark, please use daylight. ',
      })
      .expect(201);
    expect(res.body).toMatchObject({
      status: 'open',
      reason: 'Too dark, please use daylight.',
      slots: [
        { slot: 'photo_selfie', label: 'Selfie, face straight on', required: true },
        // Never provided before: may still be asked for.
        { slot: 'photo_right', required: false },
      ],
    });
    const expires = new Date(res.body.expiresAt).getTime() - Date.now();
    expect(expires).toBeGreaterThan((REPLACEMENT_TTL_DAYS - 0.01) * 86_400_000);

    const row = await db.getRepository(ReplacementRequest).findOneByOrFail({ id: res.body.id });
    const selfie = await db
      .getRepository(Material)
      .findOneByOrFail({ participantId: s.participant.id, slot: 'photo_selfie' });
    expect(row.materialIds).toEqual([selfie.id]);
    expect(selfie.replacementState).toBe('requested');
    expect(
      (await db.getRepository(Participant).findOneByOrFail({ id: s.participant.id }))
        .materialsStatus,
    ).toBe(MaterialsStatus.ReplacementRequested);

    // C14 flags the card.
    const list = (
      await request(server())
        .get(`/api/projects/${s.project.id}/materials`)
        .set('Authorization', s.auth)
        .expect(200)
    ).body;
    expect(list.roles[0].members[0]).toMatchObject({
      outstanding: true,
      replacement: { id: res.body.id, slots: ['photo_selfie', 'photo_right'] },
    });

    const again = await request(server())
      .post(s.base)
      .set('Authorization', s.auth)
      .send({ slots: ['photo_left'], reason: 'x' })
      .expect(409);
    expect(again.body.error).toBe('replacement_already_open');
    // Two at the same time: still one.
    const s2 = await setup();
    const both = await Promise.all(
      [1, 2].map(() =>
        request(server())
          .post(s2.base)
          .set('Authorization', s2.auth)
          .send({ slots: ['photo_left'], reason: 'Blurry' }),
      ),
    );
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('validates the slots, the reason, the owner and the project state', async () => {
    const s = await setup();
    const post = (body: object, auth = s.auth, url = s.base) =>
      request(server()).post(url).set('Authorization', auth).send(body);
    expect((await post({ slots: ['voice_line'], reason: 'x' }).expect(422)).body).toMatchObject({
      error: 'unknown_slot',
      slots: ['voice_line'],
    });
    await post({ slots: [], reason: 'x' }).expect(400);
    await post({ slots: ['photo_selfie'], reason: '   ' }).expect(400);
    await post({ slots: ['photo_selfie'], reason: 'x'.repeat(501) }).expect(400);
    await post({ slots: ['../etc'], reason: 'x' }).expect(400);

    const other = await makeCreator(db);
    await post(
      { slots: ['photo_selfie'], reason: 'x' },
      `Bearer ${await accessTokenFor(app, other)}`,
    ).expect(404);
    const stranger = await setup();
    await post({ slots: ['photo_selfie'], reason: 'x' }, s.auth, stranger.base).expect(404);

    await db.getRepository(Project).update(s.project.id, { status: ProjectStatus.Released });
    expect((await post({ slots: ['photo_selfie'], reason: 'x' }).expect(409)).body.error).toBe(
      'materials_locked',
    );
  });

  it('fan flow: P01 link, only requested slots, submit, old version hidden, P03 and C-E07', async () => {
    const s = await setup();
    const created = await request(server())
      .post(s.base)
      .set('Authorization', s.auth)
      .send({ slots: ['photo_selfie'], reason: 'Blurry' })
      .expect(201);
    const requestId = created.body.id as string;
    await sendOutbox();
    const p01 = outbox.find((m) => m.idempotencyKey === `replacement:${requestId}:P01`);
    expect(p01?.to).toBe(s.email);
    expect(p01!.text).toMatch(/Selfie, face straight on/);
    expect(p01!.text).toMatch(/Reason: Blurry/);
    expect(p01!.text).not.toMatch(/Secret Villain/);
    const link = /\/cast\/([A-Za-z0-9_-]+)\?request=([0-9a-f-]+)/.exec(p01!.text)!;
    expect(link[2]).toBe(requestId);
    const token = link[1];

    // F04 variant.
    const view = (
      await request(server()).get(`/api/cast/${token}/replacements/${requestId}`).expect(200)
    ).body;
    expect(view).toMatchObject({
      status: 'open',
      reason: 'Blurry',
      slots: [{ slot: 'photo_selfie' }],
    });
    expect(JSON.stringify(view)).not.toMatch(/Secret Villain/);
    expect(
      (await request(server()).get(`/api/cast/${token}/materials`).expect(200)).body.replacement.id,
    ).toBe(requestId);

    // Not requested: refused through the request.
    const wrong = await upload(token, 'photo_left', requestId);
    expect(wrong.status).toBe(422);
    expect(wrong.body.error).toBe('slot_not_requested');
    // Submitting before uploading: incomplete.
    const early = await request(server())
      .post(`/api/cast/${token}/replacements/${requestId}/submit`)
      .expect(422);
    expect(early.body).toMatchObject({
      error: 'replacement_incomplete',
      missing: ['photo_selfie'],
    });

    const oldSelfie = await db
      .getRepository(Material)
      .findOneByOrFail({ participantId: s.participant.id, slot: 'photo_selfie' });
    await upload(token, 'photo_selfie', requestId);
    const done = await request(server())
      .post(`/api/cast/${token}/replacements/${requestId}/submit`)
      .expect(200);
    expect(done.body.status).toBe('fulfilled');
    expect(
      (await db.getRepository(Material).findOneByOrFail({ id: oldSelfie.id })).accessState,
    ).toBe(MaterialAccessState.Superseded);
    expect(
      (await db.getRepository(Participant).findOneByOrFail({ id: s.participant.id }))
        .materialsStatus,
    ).toBe(MaterialsStatus.Submitted);

    // C14: the new version, replaced and New; the old one gone.
    const list = (
      await request(server())
        .get(`/api/projects/${s.project.id}/materials`)
        .set('Authorization', s.auth)
        .expect(200)
    ).body;
    const member = list.roles[0].members[0];
    expect(member).toMatchObject({ outstanding: false, replacement: null, hasNew: true });
    expect(member.slots[0].file).toMatchObject({
      version: 2,
      replacementState: 'replaced',
      isNew: true,
    });
    expect(JSON.stringify(list)).not.toContain(oldSelfie.id);

    // Used: a second submit is refused, uploads through it too.
    const used = await request(server())
      .post(`/api/cast/${token}/replacements/${requestId}/submit`)
      .expect(409);
    expect(used.body).toMatchObject({ error: 'replacement_closed', status: 'fulfilled' });
    expect((await upload(token, 'photo_selfie', requestId)).status).toBe(409);

    await sendOutbox();
    expect(
      outbox.filter((m) => m.idempotencyKey === `replacement:${requestId}:P03`).map((m) => m.to),
    ).toEqual([s.email]);
    expect(
      outbox.filter((m) => m.idempotencyKey === `replacement:${requestId}:C-E07`),
    ).toHaveLength(1);
    // The replacement upload itself did not send the hourly C-E07 as well.
    expect(
      await db
        .getRepository(DomainEvent)
        .countBy({ aggregateId: s.participant.id, type: 'participant.materials_updated' }),
    ).toBe(0);
  });

  it('cancelling the project cancels its open requests', async () => {
    const s = await setup();
    const created = await request(server())
      .post(s.base)
      .set('Authorization', s.auth)
      .send({ slots: ['photo_selfie'], reason: 'x' })
      .expect(201);
    await request(server())
      .post(`/api/projects/${s.project.id}/cancel`)
      .set('Authorization', s.auth)
      .send({ confirmTitle: s.project.title })
      .expect(200);
    expect(
      (await db.getRepository(ReplacementRequest).findOneByOrFail({ id: created.body.id })).status,
    ).toBe(ReplacementRequestStatus.Cancelled);
    expect(
      (
        await request(server())
          .get(`/api/cast/${s.token}/replacements/${created.body.id}`)
          .expect(200)
      ).body.status,
    ).toBe('cancelled');
  });

  it('another fan cannot read or answer the request', async () => {
    const s = await setup();
    const created = await request(server())
      .post(s.base)
      .set('Authorization', s.auth)
      .send({ slots: ['photo_selfie'], reason: 'x' })
      .expect(201);
    const other = await setup();
    await request(server())
      .get(`/api/cast/${other.token}/replacements/${created.body.id}`)
      .expect(404);
    await request(server())
      .post(`/api/cast/${other.token}/replacements/${created.body.id}/submit`)
      .expect(404);
    expect((await upload(other.token, 'photo_selfie', created.body.id)).status).toBe(404);
  });

  it('P02 after 3 days once, expiry after 7: expired link, card no longer flagged', async () => {
    const s = await setup({ gift: true });
    const created = await request(server())
      .post(s.base)
      .set('Authorization', s.auth)
      .send({ slots: ['photo_left'], reason: 'Cropped' })
      .expect(201);
    const id = created.body.id as string;
    const replacements = app.get(ReplacementsService);
    const day = 86_400_000;
    expect((await replacements.sweep(new Date(Date.now() + 2 * day))).reminded).toBe(0);
    await replacements.sweep(new Date(Date.now() + 3 * day + 60_000));
    await replacements.sweep(new Date(Date.now() + 4 * day));
    await sendOutbox();
    const p02 = outbox.filter((m) => m.idempotencyKey === `replacement:${id}:P02`);
    expect(p02.map((m) => m.to)).toEqual([s.email]);
    expect(p02[0].text).toMatch(/\?request=/);
    // A gift's P01 doesn't name the role either.
    expect(outbox.find((m) => m.idempotencyKey === `replacement:${id}:P01`)!.text).not.toMatch(
      /Secret Villain/,
    );

    await replacements.sweep(new Date(Date.now() + 8 * day));
    expect((await db.getRepository(ReplacementRequest).findOneByOrFail({ id })).status).toBe(
      ReplacementRequestStatus.Expired,
    );
    const view = (
      await request(server()).get(`/api/cast/${s.token}/replacements/${id}`).expect(200)
    ).body;
    expect(view.status).toBe('expired');
    const support = (await request(server()).get(`/api/cast/${s.token}`).expect(200)).body
      .supportEmail;
    expect(support).toMatch(/@/);
    expect(
      (await request(server()).post(`/api/cast/${s.token}/replacements/${id}/submit`).expect(409))
        .body.status,
    ).toBe('expired');
    expect(
      (await db.getRepository(Participant).findOneByOrFail({ id: s.participant.id }))
        .materialsStatus,
    ).toBe(MaterialsStatus.Submitted);
    expect(
      await db
        .getRepository(Material)
        .countBy({ participantId: s.participant.id, replacementState: 'requested' }),
    ).toBe(0);
    // A new request is possible again.
    await request(server())
      .post(s.base)
      .set('Authorization', s.auth)
      .send({ slots: ['photo_left'], reason: 'Again' })
      .expect(201);
  });

  it('an expired request the job has not swept yet does not block a new one', async () => {
    const s = await setup();
    const first = await request(server())
      .post(s.base)
      .set('Authorization', s.auth)
      .send({ slots: ['photo_selfie'], reason: 'Blurry' })
      .expect(201);
    await db
      .getRepository(ReplacementRequest)
      .update(first.body.id, { expiresAt: new Date(Date.now() - 1000) });
    // The fan's page already treats it as expired.
    expect(
      (await request(server()).get(`/api/cast/${s.token}/materials`).expect(200)).body.replacement,
    ).toBeNull();
    const second = await request(server())
      .post(s.base)
      .set('Authorization', s.auth)
      .send({ slots: ['photo_selfie'], reason: 'Still blurry' })
      .expect(201);
    expect(second.body.id).not.toBe(first.body.id);
    expect(
      (await db.getRepository(ReplacementRequest).findOneByOrFail({ id: first.body.id })).status,
    ).toBe(ReplacementRequestStatus.Expired);
    expect(
      (await db.getRepository(Participant).findOneByOrFail({ id: s.participant.id }))
        .materialsStatus,
    ).toBe(MaterialsStatus.ReplacementRequested);
  });
});
