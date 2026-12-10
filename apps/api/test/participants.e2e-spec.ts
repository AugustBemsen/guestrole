import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  MaterialAccessState,
  ProjectStatus,
  SpotState,
  STANDARD_PHOTO_SLOTS,
} from '@guestrole/shared';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Material } from '../src/modules/materials/entities/material.entity';
import { Consent } from '../src/modules/orders/entities/consent.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StorageService } from '../src/modules/storage/storage.service';
import {
  ALL_CONSENTS,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
  uploadMaterial,
} from './fixtures';

// GR-13 (API side): participant drafts, slot rules and consent. Needs S3 (MinIO or moto).
describe('participant drafts (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let jpeg: Buffer;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    await app.get(StorageService).ensureBuckets();
    jpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#2e86de' } })
      .jpeg()
      .toBuffer();
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();

  async function openRole(projectOverrides = {}, roleOverrides = {}) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
      ...projectOverrides,
    });
    return { project, role: await makeRole(db, project.id, roleOverrides) };
  }

  async function draft(roleId: string) {
    const res = await request(server())
      .post('/api/participants')
      .send({ roleId, name: '  Sam Fan ', email: 'Sam.Fan@Example.com' })
      .expect(201);
    return res;
  }

  it('creates a draft with an httpOnly cookie and resumes it with the cookie', async () => {
    const { role } = await openRole();
    const res = await draft(role.id);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.draft).toMatchObject({
      roleId: role.id,
      name: 'Sam Fan',
      email: 'sam.fan@example.com',
      materialsStatus: 'incomplete',
      completeness: { complete: false, missingConsents: ['consent'] },
    });
    expect(res.body.draft.slots.map((s: { slot: string }) => s.slot)).toEqual(
      STANDARD_PHOTO_SLOTS.map((s) => s.slot),
    );
    const cookie = ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('gr_participant='));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Max-Age=7200/);

    const me = await request(server())
      .get('/api/participants/me')
      .set('Cookie', cookie!.split(';')[0])
      .expect(200);
    expect(me.body.id).toBe(res.body.draft.id);
  });

  it('validates name and email, and refuses closed projects', async () => {
    const { role } = await openRole();
    await request(server())
      .post('/api/participants')
      .send({ roleId: role.id, name: '', email: 'not-an-email' })
      .expect(400);

    const closed = await openRole({ closesAt: new Date(Date.now() - 1000) });
    const res = await request(server())
      .post('/api/participants')
      .send({ roleId: closed.role.id, name: 'Sam', email: 'sam@example.com' })
      .expect(409);
    expect(res.body.error).toBe('project_closed');

    const draftProject = await openRole({ status: ProjectStatus.Draft });
    await request(server())
      .post('/api/participants')
      .send({ roleId: draftProject.role.id, name: 'Sam', email: 'sam@example.com' })
      .expect(409);
  });

  it('refuses a new draft when every spot is sold, but not while one is only reserved', async () => {
    const { role } = await openRole();
    const spot = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id });
    await occupySpot(db, role, spot, SpotState.Reserved);
    await draft(role.id);

    const sold = await openRole();
    const soldSpot = await db.getRepository(Spot).findOneByOrFail({ roleId: sold.role.id });
    await occupySpot(db, sold.role, soldSpot, SpotState.Sold);
    const res = await request(server())
      .post('/api/participants')
      .send({ roleId: sold.role.id, name: 'Sam', email: 'sam@example.com' })
      .expect(409);
    expect(res.body.error).toBe('sold_out');
  });

  it('needs a valid draft token', async () => {
    await request(server()).get('/api/participants/me').expect(401);
    await request(server())
      .get('/api/participants/me')
      .set('X-Participant-Token', 'nope')
      .expect(401);
  });

  it('accepts uploads only into the role slots, with the right kind', async () => {
    const { role } = await openRole(
      {},
      { extras: [{ slot: 'voice_line', kind: 'voice', label: 'Line' }] },
    );
    const { token } = (await draft(role.id)).body;
    const bad = await request(server())
      .post('/api/materials/uploads')
      .set('X-Participant-Token', token)
      .send({ slot: 'photo_backstage', mime: 'image/jpeg', sizeBytes: 100 })
      .expect(422);
    expect(bad.body.error).toBe('unknown_slot');
    const wrong = await request(server())
      .post('/api/materials/uploads')
      .set('X-Participant-Token', token)
      .send({ slot: 'voice_line', mime: 'image/jpeg', sizeBytes: 100 })
      .expect(422);
    expect(wrong.body.error).toBe('wrong_kind_for_slot');
  });

  it('rejects consent without the 18+ box and lists what is missing', async () => {
    const { role } = await openRole({ disclosures: { aiGeneration: true, modelTraining: true } });
    const { token } = (await draft(role.id)).body;
    const res = await request(server())
      .post('/api/participants/me/consent')
      .set('X-Participant-Token', token)
      .send({ ...ALL_CONSENTS, age18Plus: false })
      .expect(422);
    expect(res.body.missing).toEqual(['age_18_plus', 'training']);
  });

  it('is complete with the one required selfie and full consent', async () => {
    const { role } = await openRole();
    const { token, draft: created } = (await draft(role.id)).body;

    // Optional angles alone are not enough.
    await uploadMaterial(app, token, 'photo_left', jpeg);
    const noSelfie = await request(server())
      .get('/api/participants/me')
      .set('X-Participant-Token', token)
      .expect(200);
    expect(noSelfie.body.completeness.missingSlots).toEqual(['photo_selfie']);

    await uploadMaterial(app, token, 'photo_selfie', jpeg);
    const consented = await request(server())
      .post('/api/participants/me/consent')
      .set('X-Participant-Token', token)
      .set('X-Forwarded-For', '203.0.113.7')
      .send(ALL_CONSENTS)
      .expect(200);
    expect(consented.body.completeness).toEqual({
      complete: true,
      missingSlots: [],
      missingConsents: [],
    });
    expect(consented.body.consent).toMatchObject({ age18Plus: true, version: '2026-12' });

    // A change makes a new consent row; the old one is kept.
    await request(server())
      .post('/api/participants/me/consent')
      .set('X-Participant-Token', token)
      .send(ALL_CONSENTS)
      .expect(200);
    const rows = await db
      .getRepository(Consent)
      .createQueryBuilder('c')
      .addSelect('c.ipHash')
      .where('c.participantId = :id', { id: created.id })
      .getMany();
    expect(rows).toHaveLength(2);
    expect(rows[0].ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows.every((r) => r.acceptedRefundPolicyVersion === '2026-12')).toBe(true);
  });

  it('will not swap a file through the draft link once the order is live (GR-54)', async () => {
    const { role } = await openRole();
    const { token, draft: created } = (await draft(role.id)).body;
    const paidSelfie = await uploadMaterial(app, token, 'photo_selfie', jpeg);

    // A second upload URL taken before checkout, put but not confirmed yet.
    const pending = await request(server())
      .post('/api/materials/uploads')
      .set('X-Participant-Token', token)
      .send({ slot: 'photo_selfie', mime: 'image/jpeg', sizeBytes: jpeg.length })
      .expect(201);
    await fetch(pending.body.upload.url, {
      method: 'PUT',
      headers: pending.body.upload.headers,
      body: new Uint8Array(jpeg),
    });

    // The order goes live (checkout started, then paid).
    const spot = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id, spotNumber: 1 });
    const order = await occupySpot(db, role, spot, SpotState.Sold);
    await db.getRepository(Participant).update(created.id, { orderId: order.id });

    const res = await request(server())
      .post(`/api/materials/${pending.body.materialId}/confirm`)
      .set('X-Participant-Token', token)
      .expect(409);
    expect(res.body.error).toBe('draft_locked');
    const kept = await db.getRepository(Material).findOneByOrFail({ id: paidSelfie });
    expect(kept.accessState).toBe(MaterialAccessState.PendingPayment);
    const swapped = await db
      .getRepository(Material)
      .findOneByOrFail({ id: pending.body.materialId });
    expect(swapped.verifiedAt).toBeNull();
  });
});
