import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MaterialAccessState, PaymentStatus, ProjectStatus, SpotState } from '@guestrole/shared';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fromBuffer, type Entry } from 'yauzl';
import { createApp } from '../src/app';
import { MaterialExportsService } from '../src/modules/materials/material-exports.service';
import { Material } from '../src/modules/materials/entities/material.entity';
import { Consent } from '../src/modules/orders/entities/consent.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { CastLinkService } from '../src/modules/participant-access/cast-link.service';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StorageService } from '../src/modules/storage/storage.service';
import {
  accessTokenFor,
  ALL_CONSENTS,
  makeCreator,
  makeProject,
  occupySpot,
  uploadMaterial,
} from './fixtures';

const audio = (name: string) => readFileSync(join(__dirname, 'audio', name));

/** A mono 8 kHz 16-bit WAV of `seconds` of a quiet tone. */
function wav(seconds: number): Buffer {
  const rate = 8000;
  const samples = Math.round(seconds * rate);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    data.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 3000), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function unzip(buffer: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    fromBuffer(buffer, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      const out = new Map<string, Buffer>();
      zip.on('entry', (entry: Entry) => {
        zip.openReadStream(entry, (e, stream) => {
          if (e) return reject(e);
          const chunks: Buffer[] = [];
          stream.on('data', (c: Buffer) => chunks.push(c));
          stream.on('end', () => {
            out.set(entry.fileName, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => resolve(out));
      zip.on('error', reject);
      zip.readEntry();
    });
  });
}

// GR-38: optional voice recordings as role extras (beta flag on for these tests).
describe('voice recordings (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let jpeg: Buffer;

  beforeAll(async () => {
    process.env.FEATURE_VOICE_REQUIREMENTS = 'true';
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    await app.get(StorageService).ensureBuckets();
    jpeg = await sharp({
      create: { width: 64, height: 64, channels: 3, background: '#2e86de' },
    })
      .jpeg()
      .toBuffer();
  });
  afterEach(() => {
    process.env.FEATURE_VOICE_REQUIREMENTS = 'true';
  });
  afterAll(async () => {
    delete process.env.FEATURE_VOICE_REQUIREMENTS;
    await app.close();
  });

  const server = () => app.getHttpServer();

  /** A creator with a draft project (roles can be edited) and their auth header. */
  async function draftProject() {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id);
    return { creator, project, auth: `Bearer ${await accessTokenFor(app, creator)}` };
  }

  const createRole = (auth: string, projectId: string, extras: unknown[]) =>
    request(server())
      .post(`/api/projects/${projectId}/roles`)
      .set('Authorization', auth)
      .send({ name: 'Radio Host', priceCents: 2500, totalSpots: 3, extras });

  describe('role editor (C08)', () => {
    it('stores a voice slot with its prompt and limit, 60 seconds by default', async () => {
      const s = await draftProject();
      const res = await createRole(s.auth, s.project.id, [
        {
          label: 'Read the line',
          kind: 'voice',
          required: true,
          prompt: '  Say "Good evening, Gotham"  ',
          maxSeconds: 30,
        },
        { label: 'Laugh', kind: 'voice', required: false },
        { label: 'Costume', kind: 'photo', required: false },
      ]).expect(201);
      const [line, laugh, costume] = res.body.extras;
      expect(line).toMatchObject({
        kind: 'voice',
        required: true,
        prompt: 'Say "Good evening, Gotham"',
        maxSeconds: 30,
      });
      expect(line.slot).toMatch(/^voice_[0-9a-f]{8}$/);
      expect(laugh).toMatchObject({ kind: 'voice', prompt: null, maxSeconds: 60 });
      expect(costume.slot).toMatch(/^extra_/);
      expect(costume).not.toHaveProperty('maxSeconds');
    });

    it('refuses bad voice settings', async () => {
      const s = await draftProject();
      const cases: [unknown, number, string?][] = [
        [{ label: 'X', kind: 'voice', required: true, maxSeconds: 4 }, 400],
        [{ label: 'X', kind: 'voice', required: true, maxSeconds: 301 }, 400],
        [{ label: 'X', kind: 'voice', required: true, maxSeconds: 1.5 }, 400],
        [{ label: 'X', kind: 'voice', required: true, maxSeconds: 'lots' }, 400],
        [{ label: 'X', kind: 'voice', required: true, maxSeconds: -60 }, 400],
        [{ label: 'X', kind: 'voice', required: true, prompt: 'p'.repeat(301) }, 400],
        [{ label: 'X', kind: 'voice', required: true, prompt: { a: 1 } }, 400],
        [{ label: 'X', kind: 'photo', required: true, maxSeconds: 30 }, 400, 'invalid_extra'],
        [{ label: 'X', kind: 'photo', required: true, prompt: 'Smile' }, 400, 'invalid_extra'],
        [{ label: 'X', kind: 'video', required: true }, 400],
      ];
      for (const [extra, status, error] of cases) {
        const res = await createRole(s.auth, s.project.id, [extra]);
        expect(res.status, JSON.stringify(extra)).toBe(status);
        if (error) expect(res.body.error).toBe(error);
      }
      // A 300-character prompt and the 5 and 300 second limits are fine.
      await createRole(s.auth, s.project.id, [
        { label: 'A', kind: 'voice', required: true, prompt: 'p'.repeat(300), maxSeconds: 5 },
        { label: 'B', kind: 'voice', required: false, maxSeconds: 300 },
      ]).expect(201);
    });

    it('keeps a slot key to its kind and refuses voice while the feature is off', async () => {
      const s = await draftProject();
      const created = await createRole(s.auth, s.project.id, [
        { label: 'Line', kind: 'voice', required: true },
      ]).expect(201);
      const slot = created.body.extras[0].slot as string;
      const res = await request(server())
        .patch(`/api/roles/${created.body.id}`)
        .set('Authorization', s.auth)
        .send({ extras: [{ slot, label: 'Line', kind: 'photo', required: true }] })
        .expect(400);
      expect(res.body).toMatchObject({ error: 'slot_kind_changed', slot });

      process.env.FEATURE_VOICE_REQUIREMENTS = 'false';
      const off = await createRole(s.auth, s.project.id, [
        { label: 'Line', kind: 'voice', required: true },
      ]).expect(400);
      expect(off.body.error).toBe('feature_disabled');
    });
  });

  /** A live role with a voice slot and a fan draft on it. */
  async function fanOnVoiceRole(opts: { required?: boolean; maxSeconds?: number } = {}) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
    });
    const voiceSlot = {
      slot: 'voice_line',
      label: 'Read the line',
      kind: 'voice',
      required: opts.required ?? false,
      prompt: 'Say hello',
      maxSeconds: opts.maxSeconds ?? 10,
    };
    const role = await db.query(
      `INSERT INTO roles (project_id, name, price_cents, total_spots, extras, consent_version)
       VALUES ($1, 'Radio Host', 2500, 2, $2, '2026-12') RETURNING id`,
      [project.id, JSON.stringify([voiceSlot])],
    );
    const roleId = role[0].id as string;
    await db.query(
      `INSERT INTO spots (role_id, spot_number) SELECT $1, g FROM generate_series(1, 2) g`,
      [roleId],
    );
    const draft = await request(server())
      .post('/api/participants')
      .send({ roleId, name: 'Sam Fan', email: 'sam@example.com' })
      .expect(201);
    return {
      creator,
      project,
      roleId,
      token: draft.body.token as string,
      participantId: draft.body.draft.id as string,
    };
  }

  async function upload(token: string, slot: string, mime: string, body: Buffer) {
    const res = await request(server())
      .post('/api/materials/uploads')
      .set('X-Participant-Token', token)
      .send({ slot, mime, sizeBytes: body.length });
    if (res.status !== 201) return { status: res.status, body: res.body, id: null };
    await fetch(res.body.upload.url, {
      method: 'PUT',
      headers: res.body.upload.headers,
      body: new Uint8Array(body),
    });
    const confirmed = await request(server())
      .post(`/api/materials/${res.body.materialId}/confirm`)
      .set('X-Participant-Token', token);
    return { status: confirmed.status, body: confirmed.body, id: res.body.materialId as string };
  }

  it('accepts uploads and browser recordings and stores the audio type and length', async () => {
    const fan = await fanOnVoiceRole();
    const cases: [string, string, Buffer, string][] = [
      ['wav', 'audio/wav', wav(2), 'audio/wav'],
      ['mp3', 'audio/mpeg', audio('voice-2s.mp3'), 'audio/mpeg'],
      ['m4a', 'audio/x-m4a', audio('voice-2s.m4a'), 'audio/x-m4a'],
      ['chrome webm', 'audio/webm', audio('recorded-2s.webm'), 'audio/webm'],
      ['firefox ogg', 'audio/ogg', audio('recorded-2s.ogg'), 'audio/ogg'],
      ['safari mp4', 'audio/mp4', audio('recorded-2s.mp4'), 'audio/mp4'],
    ];
    for (const [name, mime, body, stored] of cases) {
      const res = await upload(fan.token, 'voice_line', mime, body);
      expect(res.status, `${name}: ${JSON.stringify(res.body)}`).toBe(200);
      const row = await db.getRepository(Material).findOneByOrFail({ id: res.id! });
      expect(row.mime, name).toBe(stored);
      expect(row.durationMs, name).toBeGreaterThan(1900);
      expect(row.durationMs, name).toBeLessThan(2200);
    }
    // The latest one is the live version; the others are superseded.
    const live = await db.getRepository(Material).findBy({
      participantId: fan.participantId,
      slot: 'voice_line',
      accessState: MaterialAccessState.PendingPayment,
    });
    expect(live).toHaveLength(1);
  });

  it('refuses recordings that are too long, too short, video, broken or not audio, and deletes them', async () => {
    const fan = await fanOnVoiceRole({ maxSeconds: 5 });
    const cases: [string, string, Buffer, string][] = [
      ['too long', 'audio/wav', wav(7), 'voice_too_long'],
      ['too short', 'audio/wav', wav(0.4), 'voice_too_short'],
      ['has video', 'audio/webm', audio('with-video.webm'), 'voice_has_video'],
      ['photo bytes', 'audio/wav', jpeg, 'file_type_mismatch'],
      [
        'text',
        'audio/mpeg',
        Buffer.from('ID3 just some text pretending to be audio'),
        'voice_unreadable',
      ],
      ['truncated wav', 'audio/wav', wav(2).subarray(0, 30), 'voice_unreadable'],
    ];
    for (const [name, mime, body, error] of cases) {
      const res = await upload(fan.token, 'voice_line', mime, body);
      expect(res.status, name).toBe(422);
      expect(res.body.error, name).toBe(error);
      if (error === 'voice_too_long') expect(res.body.maxSeconds).toBe(5);
      const row = await db
        .getRepository(Material)
        .findOne({ where: { id: res.id! }, withDeleted: true });
      expect(row?.deletedAt, name).toBeTruthy();
    }
    // Exactly at the limit (plus encoder padding) is fine.
    expect((await upload(fan.token, 'voice_line', 'audio/wav', wav(5))).status).toBe(200);
    // Audio into a photo slot, and a photo into the voice slot, are refused before upload.
    const wrong = await request(server())
      .post('/api/materials/uploads')
      .set('X-Participant-Token', fan.token)
      .send({ slot: 'photo_selfie', mime: 'audio/wav', sizeBytes: 100 })
      .expect(422);
    expect(wrong.body.error).toBe('wrong_kind_for_slot');
    await request(server())
      .post('/api/materials/uploads')
      .set('X-Participant-Token', fan.token)
      .send({ slot: 'voice_line', mime: 'video/webm', sizeBytes: 100 })
      .expect(422);
    await request(server())
      .post('/api/materials/uploads')
      .set('X-Participant-Token', fan.token)
      .send({ slot: 'voice_line', mime: 'audio/wav', sizeBytes: 25 * 1024 * 1024 + 1 })
      .expect(422);
  });

  it('needs voice consent for an optional recording once one is given, and shows the box on F03', async () => {
    const fan = await fanOnVoiceRole({ required: false });
    await uploadMaterial(app, fan.token, 'photo_selfie', jpeg);
    const noVoice = await request(server())
      .post('/api/participants/me/consent')
      .set('X-Participant-Token', fan.token)
      .send(ALL_CONSENTS)
      .expect(200);
    expect(noVoice.body.completeness.complete).toBe(true);
    expect(noVoice.body.slots.find((s: { slot: string }) => s.slot === 'voice_line')).toMatchObject(
      {
        kind: 'voice',
        prompt: 'Say hello',
        maxSeconds: 10,
      },
    );

    await upload(fan.token, 'voice_line', 'audio/wav', wav(2));
    const draft = await request(server())
      .get('/api/participants/me')
      .set('X-Participant-Token', fan.token)
      .expect(200);
    expect(draft.body.completeness).toMatchObject({ complete: false, missingConsents: ['voice'] });
    const withVoice = await request(server())
      .post('/api/participants/me/consent')
      .set('X-Participant-Token', fan.token)
      .send({ ...ALL_CONSENTS, voice: true })
      .expect(200);
    expect(withVoice.body.completeness.complete).toBe(true);

    const required = await fanOnVoiceRole({ required: true });
    await uploadMaterial(app, required.token, 'photo_selfie', jpeg);
    const missing = await request(server())
      .post('/api/participants/me/consent')
      .set('X-Participant-Token', required.token)
      .send(ALL_CONSENTS)
      .expect(422);
    expect(missing.body.missing).toEqual(['voice']);
  });

  /** Pays the fan's order straight in the DB and returns their cast link. */
  async function pay(fan: Awaited<ReturnType<typeof fanOnVoiceRole>>) {
    const spot = await db
      .getRepository(Spot)
      .findOneByOrFail({ roleId: fan.roleId, spotNumber: 1 });
    const role = { id: fan.roleId, priceCents: 2500 } as never;
    const order = await occupySpot(db, role, spot, SpotState.Sold);
    await db.getRepository(Order).update(order.id, {
      participantId: fan.participantId,
      paymentStatus: PaymentStatus.Paid,
    });
    await db
      .getRepository(Participant)
      .update(fan.participantId, { orderId: order.id, materialsStatus: 'submitted' as never });
    await db
      .getRepository(Material)
      .update({ participantId: fan.participantId }, { accessState: MaterialAccessState.Available });
    return (await app.get(CastLinkService).issue(fan.participantId)).token;
  }

  it('lets the creator play and export a recording only with voice consent', async () => {
    const fan = await fanOnVoiceRole();
    await uploadMaterial(app, fan.token, 'photo_selfie', jpeg);
    await upload(fan.token, 'voice_line', 'audio/wav', wav(2));
    await request(server())
      .post('/api/participants/me/consent')
      .set('X-Participant-Token', fan.token)
      .send({ ...ALL_CONSENTS, voice: true })
      .expect(200);
    await pay(fan);
    const auth = `Bearer ${await accessTokenFor(app, fan.creator)}`;
    const view = async () =>
      (
        await request(server())
          .get(`/api/projects/${fan.project.id}/materials`)
          .set('Authorization', auth)
          .expect(200)
      ).body.roles[0].members[0].slots.find((s: { slot: string }) => s.slot === 'voice_line');

    const voice = await view();
    expect(voice.file).toMatchObject({ mime: 'audio/wav', previewUrl: null });
    expect(voice.file.durationMs).toBeGreaterThan(1900);
    expect(voice.file.fileName).toMatch(/-voice_line-v1\.wav$/);
    const played = await fetch(voice.file.playUrl);
    expect(played.status).toBe(200);
    expect(played.headers.get('content-type')).toBe('audio/wav');
    expect(played.headers.get('content-disposition')).toBe('inline');

    const exportsSvc = app.get(MaterialExportsService);
    const base = `/api/projects/${fan.project.id}/materials/exports`;
    const started = await request(server())
      .post(base)
      .set('Authorization', auth)
      .send({})
      .expect(202);
    while (await exportsSvc.buildNext()) {
      // drain
    }
    const ready = (
      await request(server())
        .get(`${base}/${started.body.id}`)
        .set('Authorization', auth)
        .expect(200)
    ).body;
    const zip = await unzip(Buffer.from(await (await fetch(ready.download.url)).arrayBuffer()));
    expect([...zip.keys()].some((n) => n.endsWith('-voice_line-v1.wav'))).toBe(true);

    // Voice consent withdrawn (a new consent row without it): the recording disappears for the creator.
    const consent = await db.getRepository(Consent).save({
      participantId: fan.participantId,
      consentVersion: '2026-12',
      scopes: { likeness: true, voice: false, training: false, aiDisclosure: true },
      age18Plus: true,
      acceptedRefundPolicyVersion: '2026-12',
    });
    await db.getRepository(Participant).update(fan.participantId, { consentId: consent.id });
    expect((await view()).file).toBeNull();
  });

  it('asks a paid fan for voice consent before a recording on the cast link', async () => {
    const fan = await fanOnVoiceRole();
    await uploadMaterial(app, fan.token, 'photo_selfie', jpeg);
    await request(server())
      .post('/api/participants/me/consent')
      .set('X-Participant-Token', fan.token)
      .send(ALL_CONSENTS)
      .expect(200);
    const link = await pay(fan);
    const page = await request(server()).get(`/api/cast/${link}/materials`).expect(200);
    expect(page.body.slots.find((s: { slot: string }) => s.slot === 'voice_line')).toMatchObject({
      prompt: 'Say hello',
      maxSeconds: 10,
    });
    const res = await request(server())
      .post(`/api/cast/${link}/materials/upload-url`)
      .send({ slot: 'voice_line', mime: 'audio/wav', sizeBytes: 1000 })
      .expect(409);
    expect(res.body.error).toBe('voice_consent_required');
  });
});
