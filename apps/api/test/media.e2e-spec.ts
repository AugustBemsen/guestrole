import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { ActionTokenPurpose, MaterialAccessState } from '@guestrole/shared';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { ActionTokensService } from '../src/modules/auth/action-tokens.service';
import { Material } from '../src/modules/materials/entities/material.entity';
import { MediaService } from '../src/modules/materials/media.service';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { StorageService } from '../src/modules/storage/storage.service';
import { makeCreator, makeProject, makeRole } from './fixtures';

// GR-12: private media storage. Needs S3 (MinIO from docker-compose, or CI's).
describe('private media storage (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let storage: StorageService;
  let jpeg: Buffer;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    storage = app.get(StorageService);
    await storage.ensureBuckets();
    jpeg = await sharp({
      create: { width: 1600, height: 1200, channels: 3, background: '#c0392b' },
    })
      .jpeg()
      .toBuffer();
  });
  afterAll(() => app.close());

  /** A participant draft and its token, as the fan would hold after GR-13. */
  async function participantWithToken() {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id);
    const role = await makeRole(db, project.id);
    const participant = await db.getRepository(Participant).save({ roleId: role.id });
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, participant.id, 3600);
    return { participant, token, creator };
  }

  async function upload(token: string, body: Buffer, mime: string, slot = 'photo_selfie') {
    const server = app.getHttpServer();
    const res = await request(server)
      .post('/api/materials/uploads')
      .set('X-Participant-Token', token)
      .send({ slot, mime, sizeBytes: body.length })
      .expect(201);
    const put = await fetch(res.body.upload.url, {
      method: 'PUT',
      headers: res.body.upload.headers,
      body: new Uint8Array(body),
    });
    expect(put.status).toBe(200);
    return res.body.materialId as string;
  }

  it('uploads, verifies, previews and serves a photo only through a signed URL', async () => {
    const { participant, token } = await participantWithToken();
    const server = app.getHttpServer();
    const id = await upload(token, jpeg, 'image/jpeg');

    const confirmed = await request(server)
      .post(`/api/materials/${id}/confirm`)
      .set('X-Participant-Token', token)
      .expect(200);
    expect(confirmed.body).toMatchObject({ id, mime: 'image/jpeg', version: 1 });
    expect(confirmed.body.verifiedAt).toBeTruthy();
    expect(confirmed.body).not.toHaveProperty('objectKey');
    expect(confirmed.body.accessState).toBe(MaterialAccessState.PendingPayment);

    const row = await db.getRepository(Material).findOneOrFail({
      where: { id },
      select: { id: true, objectKey: true, previewKey: true, participantId: true },
    });
    expect(row.objectKey).toMatch(/^pm\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
    expect(row.objectKey).not.toContain(participant.id);
    expect(row.previewKey).toBe(`${row.objectKey}-preview`);

    const dl = await request(server)
      .get(`/api/materials/${id}/download`)
      .set('X-Participant-Token', token)
      .expect(200);
    const file = await fetch(dl.body.url);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-disposition')).toContain('attachment');
    expect(Buffer.from(await file.arrayBuffer()).equals(jpeg)).toBe(true);

    const pv = await request(server)
      .get(`/api/materials/${id}/download`)
      .query({ variant: 'preview' })
      .set('X-Participant-Token', token)
      .expect(200);
    const meta = await sharp(
      Buffer.from(await (await fetch(pv.body.url)).arrayBuffer()),
    ).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 800, height: 600 });

    // The object is not reachable without a signature.
    const unsigned = dl.body.url.split('?')[0];
    expect((await fetch(unsigned)).status).toBe(403);
  });

  it('rejects and deletes a file whose bytes do not match the declared type', async () => {
    const { token } = await participantWithToken();
    const id = await upload(
      token,
      Buffer.from('#!/bin/sh\necho not a photo\n'.repeat(10)),
      'image/png',
    );
    await request(app.getHttpServer())
      .post(`/api/materials/${id}/confirm`)
      .set('X-Participant-Token', token)
      .expect(422);
    const row = await db.getRepository(Material).findOne({
      where: { id },
      withDeleted: true,
      select: { id: true, objectKey: true, accessState: true, deletedAt: true },
    });
    expect(row?.accessState).toBe(MaterialAccessState.Deleted);
    expect(row?.deletedAt).toBeTruthy();
    expect(await storage.head('private', row!.objectKey)).toBeNull();
  });

  it('supersedes the previous file in the same slot', async () => {
    const { token } = await participantWithToken();
    const server = app.getHttpServer();
    const first = await upload(token, jpeg, 'image/jpeg');
    await request(server)
      .post(`/api/materials/${first}/confirm`)
      .set('X-Participant-Token', token)
      .expect(200);
    const second = await upload(token, jpeg, 'image/jpeg');
    const res = await request(server)
      .post(`/api/materials/${second}/confirm`)
      .set('X-Participant-Token', token)
      .expect(200);
    expect(res.body.version).toBe(2);
    const old = await db.getRepository(Material).findOneByOrFail({ id: first });
    expect(old.accessState).toBe(MaterialAccessState.Superseded);
  });

  it('enforces type, size, token and ownership', async () => {
    const server = app.getHttpServer();
    const { token } = await participantWithToken();
    const other = await participantWithToken();

    await request(server)
      .post('/api/materials/uploads')
      .set('X-Participant-Token', token)
      .send({ slot: 'photo_selfie', mime: 'application/pdf', sizeBytes: 100 })
      .expect(422);
    await request(server)
      .post('/api/materials/uploads')
      .set('X-Participant-Token', token)
      .send({ slot: 'photo_selfie', mime: 'image/jpeg', sizeBytes: 15 * 1024 * 1024 + 1 })
      .expect(422);
    await request(server)
      .post('/api/materials/uploads')
      .set('X-Participant-Token', 'not-a-token')
      .send({ slot: 'photo_selfie', mime: 'image/jpeg', sizeBytes: 100 })
      .expect(401);

    const id = await upload(token, jpeg, 'image/jpeg');
    await request(server)
      .post(`/api/materials/${id}/confirm`)
      .set('X-Participant-Token', token)
      .expect(200);
    // Another participant's token can neither confirm nor download it.
    await request(server)
      .post(`/api/materials/${id}/confirm`)
      .set('X-Participant-Token', other.token)
      .expect(404);
    await request(server)
      .get(`/api/materials/${id}/download`)
      .set('X-Participant-Token', other.token)
      .expect(403);
  });

  it('denies the creator until the order is paid and consented', async () => {
    const { token, creator } = await participantWithToken();
    const id = await upload(token, jpeg, 'image/jpeg');
    await request(app.getHttpServer())
      .post(`/api/materials/${id}/confirm`)
      .set('X-Participant-Token', token)
      .expect(200);
    await expect(
      app.get(MediaService).createDownloadUrl(id, { kind: 'creator', creatorId: creator.id }),
    ).rejects.toMatchObject({ response: { error: 'order_not_paid' } });
  });
});
