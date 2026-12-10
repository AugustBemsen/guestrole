import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { CONSENT_VERSION, ProjectStatus, SpotState } from '@guestrole/shared';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Creator } from '../src/modules/creators/creator.entity';
import { Project } from '../src/modules/projects/entities/project.entity';
import { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { accessTokenFor, makeCreator, makeProject, makeRole } from './fixtures';

const DAY = 24 * 3600 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const monthFromNow = (months: number) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 7);
};

// GR-9: project and role draft editor with the publish gate.
describe('project editor (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let png: Buffer;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    png = await sharp({ create: { width: 64, height: 36, channels: 3, background: '#3355ff' } })
      .png()
      .toBuffer();
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();

  async function signedIn(overrides: Partial<Creator> = {}) {
    const creator = await makeCreator(db, overrides);
    return { creator, auth: `Bearer ${await accessTokenFor(app, creator)}` };
  }
  const create = (auth: string, body: object = {}) =>
    request(server()).post('/api/projects').set('Authorization', auth).send(body);
  const patch = (auth: string, id: string, body: object) =>
    request(server()).patch(`/api/projects/${id}`).set('Authorization', auth).send(body);
  const addRole = (auth: string, id: string, body: object) =>
    request(server()).post(`/api/projects/${id}/roles`).set('Authorization', auth).send(body);
  const check = (auth: string, id: string) =>
    request(server()).get(`/api/projects/${id}/publish-check`).set('Authorization', auth);
  const publish = (auth: string, id: string) =>
    request(server()).post(`/api/projects/${id}/publish`).set('Authorization', auth);

  const fullFields = () => ({
    type: 'film',
    title: 'Night Shift',
    description: 'A short film about a cafe that never closes.',
    closesAt: inDays(14),
    releaseEstimate: monthFromNow(3),
    disclosures: { modelTraining: false },
  });
  const fullRole = {
    name: 'Barista',
    typeLabel: 'Speaking',
    promisedAppearance: 'One line in the cafe scene.',
    priceCents: 2500,
    totalSpots: 3,
  };

  async function uploadArtwork(auth: string, path: string) {
    const start = await request(server())
      .post(`${path}/artwork/upload-url`)
      .set('Authorization', auth)
      .send({ mime: 'image/png', sizeBytes: png.length })
      .expect(201);
    const put = await fetch(start.body.upload.url, {
      method: 'PUT',
      headers: start.body.upload.headers,
      body: new Uint8Array(png),
    });
    expect(put.status).toBe(200);
    return start.body.key as string;
  }

  /** A draft through the API with every field and artwork, ready for roles. */
  async function fullDraft() {
    const { creator, auth } = await signedIn();
    const res = await create(auth, fullFields()).expect(201);
    const key = await uploadArtwork(auth, `/api/projects/${res.body.id}`);
    await request(server())
      .post(`/api/projects/${res.body.id}/artwork`)
      .set('Authorization', auth)
      .send({ key })
      .expect(200);
    return { creator, auth, id: res.body.id as string };
  }

  it('creates a private draft from partial fields and allows only one active project', async () => {
    const { auth } = await signedIn();
    const res = await create(auth, { title: 'Untitled idea' }).expect(201);
    expect(res.body).toMatchObject({
      status: 'draft',
      title: 'Untitled idea',
      type: null,
      artworkUrl: null,
      disclosures: { aiGeneration: true, modelTraining: null },
      roles: [],
    });
    expect(res.body.editableFields).toEqual(
      expect.arrayContaining(['type', 'title', 'disclosures', 'closesAt']),
    );

    const again = await create(auth, {}).expect(409);
    expect(again.body).toMatchObject({ error: 'other_active_project', projectId: res.body.id });
  });

  it('two tabs creating a project at once: one draft, one other_active_project', async () => {
    for (let round = 0; round < 5; round++) {
      const { creator, auth } = await signedIn();
      const results = await Promise.all([create(auth, {}), create(auth, {})]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.error).toBe('other_active_project');
      expect(await db.getRepository(Project).countBy({ creatorId: creator.id })).toBe(1);
    }
  });

  it('validates project fields', async () => {
    const { auth } = await signedIn();
    const { body } = await create(auth, {}).expect(201);
    const bad: object[] = [
      { type: 'documentary' },
      { title: 'x'.repeat(81) },
      { title: '' },
      { description: 'x'.repeat(2001) },
      { closesAt: '2027-01-10T12:00:00' }, // no time zone
      { closesAt: 'next friday' },
      { releaseEstimate: '2027-13' },
      { releaseEstimate: '2027-03-01' },
      { disclosures: { modelTraining: 'maybe' } },
      { status: 'casting_open' },
    ];
    for (const fields of bad) {
      const r = await patch(auth, body.id, fields);
      expect([JSON.stringify(fields), r.status]).toEqual([JSON.stringify(fields), 400]);
    }
    // Beta preview video is off.
    const preview = await patch(auth, body.id, { previewUrl: 'https://example.com/v.mp4' });
    expect(preview.status).toBe(400);
    expect(preview.body.error).toBe('feature_disabled');

    const ok = await patch(auth, body.id, {
      title: 'x'.repeat(80),
      description: 'x'.repeat(2000),
      closesAt: '2027-01-10T12:00:00-05:00',
    }).expect(200);
    expect(ok.body.closesAt).toBe('2027-01-10T17:00:00.000Z'); // stored in UTC
  });

  it('validates role fields: price 5.00 to 10,000.00 dollars, 1 to 500 spots, extra photo slots', async () => {
    const { auth } = await signedIn();
    const { body } = await create(auth, {}).expect(201);
    for (const priceCents of [499, 1_000_001, 25.5]) {
      await addRole(auth, body.id, { ...fullRole, priceCents }).expect(400);
    }
    for (const totalSpots of [0, 501]) {
      await addRole(auth, body.id, { ...fullRole, totalSpots }).expect(400);
    }
    await addRole(auth, body.id, { ...fullRole, priceCents: 500, totalSpots: 1 }).expect(201);
    await addRole(auth, body.id, { ...fullRole, priceCents: 1_000_000, totalSpots: 500 }).expect(
      201,
    );

    const voice = await addRole(auth, body.id, {
      ...fullRole,
      extras: [{ label: 'Say your name', kind: 'voice', required: true }],
    }).expect(400);
    expect(voice.body.error).toBe('feature_disabled');
    const dup = await addRole(auth, body.id, {
      ...fullRole,
      extras: [{ slot: 'photo_selfie', label: 'Again', kind: 'photo', required: true }],
    }).expect(400);
    expect(dup.body.error).toBe('duplicate_slot');

    const role = await addRole(auth, body.id, {
      ...fullRole,
      extras: [
        { label: 'In costume', kind: 'photo', required: true },
        { label: 'With a coffee cup', kind: 'photo', required: false },
      ],
    }).expect(201);
    expect(role.body.extras).toEqual([
      {
        slot: expect.stringMatching(/^extra_[0-9a-f]{8}$/),
        label: 'In costume',
        kind: 'photo',
        required: true,
      },
      {
        slot: expect.stringMatching(/^extra_/),
        label: 'With a coffee cup',
        kind: 'photo',
        required: false,
      },
    ]);
    // Only the selfie is required among the standard slots.
    expect(
      role.body.slots
        .filter((s: { required: boolean }) => s.required)
        .map((s: { slot: string }) => s.slot),
    ).toEqual(['photo_selfie', role.body.extras[0].slot]);
    expect(role.body.consentVersion).toBe(CONSENT_VERSION);

    // Editing keeps given slot keys, so uploads stay attached.
    const kept = role.body.extras[0].slot;
    const edited = await request(server())
      .patch(`/api/roles/${role.body.id}`)
      .set('Authorization', auth)
      .send({ extras: [{ slot: kept, label: 'In full costume', kind: 'photo', required: false }] })
      .expect(200);
    expect(edited.body.extras).toEqual([
      { slot: kept, label: 'In full costume', kind: 'photo', required: false },
    ]);
  });

  it('publish check lists every failing reason, by editor field name', async () => {
    const { auth } = await signedIn({ stripeReady: false });
    const { body } = await create(auth, {}).expect(201);
    const res = await check(auth, body.id).expect(200);
    expect(res.body.ready).toBe(false);
    expect(res.body.reasons).toEqual(
      expect.arrayContaining([
        ...[
          'type',
          'title',
          'description',
          'closesAt',
          'releaseEstimate',
          'artwork',
          'modelTraining',
        ].map((field) => ({ code: 'missing_field', field })),
        { code: 'no_roles' },
        { code: 'stripe_not_ready' },
      ]),
    );

    // Publish fails with the same reasons and the project stays a draft.
    const failed = await publish(auth, body.id).expect(422);
    expect(failed.body.error).toBe('PublishBlocked');
    expect(failed.body.reasons).toEqual(res.body.reasons);
    expect((await db.getRepository(Project).findOneByOrFail({ id: body.id })).status).toBe(
      ProjectStatus.Draft,
    );
  });

  it('publish check flags past dates and roles missing their promised appearance', async () => {
    const { auth, id } = await fullDraft();
    await patch(auth, id, {
      closesAt: inDays(-1),
      releaseEstimate: monthFromNow(-1),
    }).expect(200); // a draft may hold anything; publish decides
    const role = await addRole(auth, id, { ...fullRole, promisedAppearance: null }).expect(201);
    let reasons = (await check(auth, id).expect(200)).body.reasons;
    expect(reasons).toEqual(
      expect.arrayContaining([
        { code: 'closes_at_in_past' },
        { code: 'release_estimate_in_past' },
        { code: 'role_incomplete', roleId: role.body.id, fields: ['promisedAppearance'] },
      ]),
    );

    await patch(auth, id, { closesAt: inDays(70), releaseEstimate: monthFromNow(0) }).expect(200);
    reasons = (await check(auth, id).expect(200)).body.reasons;
    expect(reasons).toContainEqual({ code: 'release_before_close' });
  });

  it('publishes: casting open, one spot row per seat, consent version stamped', async () => {
    const { auth, id } = await fullDraft();
    const a = await addRole(auth, id, fullRole).expect(201);
    const b = await addRole(auth, id, { ...fullRole, name: 'Customer', totalSpots: 2 }).expect(201);
    // A role written outside the API without spot rows still goes on sale whole.
    const c = await makeRole(db, id, { totalSpots: 2 });
    await db.getRepository(Spot).delete({ roleId: c.id });
    await db.getRepository(Role).update(c.id, { consentVersion: null });

    expect((await check(auth, id).expect(200)).body).toEqual({ ready: true, reasons: [] });
    const res = await publish(auth, id).expect(200);
    expect(res.body).toMatchObject({
      status: 'casting_open',
      disclosures: { aiGeneration: true, modelTraining: false },
      releaseEstimateOriginal: res.body.releaseEstimate,
    });
    expect(res.body.publishedAt).toBeTruthy();
    expect(res.body.artworkUrl).toMatch(/pa\/projects\//);

    for (const [roleId, seats] of [
      [a.body.id, 3],
      [b.body.id, 2],
      [c.id, 2],
    ] as const) {
      const spots = await db
        .getRepository(Spot)
        .find({ where: { roleId }, order: { spotNumber: 'ASC' } });
      expect(spots.map((s) => [s.spotNumber, s.state])).toEqual(
        Array.from({ length: seats }, (_, i) => [i + 1, SpotState.Available]),
      );
      expect((await db.getRepository(Role).findOneByOrFail({ id: roleId })).consentVersion).toBe(
        CONSENT_VERSION,
      );
    }
    // Publishing again is a no-op.
    await publish(auth, id).expect(200);
    expect(await db.getRepository(Spot).countBy({ roleId: a.body.id })).toBe(3);
  });

  it('after publish only description, artwork, release estimate and a later closing time change', async () => {
    const { auth, id } = await fullDraft();
    await addRole(auth, id, fullRole).expect(201);
    const live = (await publish(auth, id).expect(200)).body;
    expect(live.editableFields).toEqual(['description', 'artwork', 'releaseEstimate', 'closesAt']);

    // The editor resends the whole form: unchanged locked fields are fine.
    const same = await patch(auth, id, {
      ...fullFields(),
      closesAt: live.closesAt,
      releaseEstimate: live.releaseEstimate,
      description: 'Now with a twist.',
    }).expect(200);
    expect(same.body.description).toBe('Now with a twist.');

    for (const [fields, locked] of [
      [{ title: 'New title' }, ['title']],
      [{ type: 'sketch' }, ['type']],
      [{ disclosures: { modelTraining: true } }, ['disclosures']],
      [{ title: 'X', type: 'other' }, ['type', 'title']],
    ] as const) {
      const res = await patch(auth, id, fields).expect(409);
      expect(res.body).toMatchObject({ error: 'field_locked', fields: locked });
    }

    const shorter = await patch(auth, id, { closesAt: inDays(7) }).expect(409);
    expect(shorter.body.error).toBe('closes_at_shortened');
    await patch(auth, id, { closesAt: null }).expect(409);
    const later = await patch(auth, id, { closesAt: inDays(21) }).expect(200);
    expect(new Date(later.body.closesAt).getTime()).toBeGreaterThan(
      new Date(live.closesAt).getTime(),
    );

    const past = await patch(auth, id, { releaseEstimate: monthFromNow(-1) }).expect(422);
    expect(past.body).toMatchObject({ error: 'invalid_field', field: 'releaseEstimate' });
    await patch(auth, id, { releaseEstimate: null }).expect(422);
    // A live estimate never moves without a note to the cast (GR-36).
    const silent = await patch(auth, id, { releaseEstimate: monthFromNow(6) }).expect(422);
    expect(silent.body).toMatchObject({ error: 'invalid_field', field: 'estimateChangeReason' });
    await patch(auth, id, { releaseEstimate: monthFromNow(6), estimateChangeReason: '   ' }).expect(
      422,
    );
    const delayed = await patch(auth, id, {
      releaseEstimate: monthFromNow(6),
      estimateChangeReason: 'Editing takes longer.',
    }).expect(200);
    expect(delayed.body.releaseEstimate).toBe(monthFromNow(6));
    expect(delayed.body.releaseEstimateOriginal).toBe(live.releaseEstimateOriginal);

    // New artwork replaces the old one.
    const key = await uploadArtwork(auth, `/api/projects/${id}`);
    const art = await request(server())
      .post(`/api/projects/${id}/artwork`)
      .set('Authorization', auth)
      .send({ key })
      .expect(200);
    expect(art.body.artworkUrl).toContain(key);
  });

  it('closed projects are read only and only drafts can be deleted', async () => {
    const { creator, auth } = await signedIn();
    const done = await makeProject(db, creator.id, { status: ProjectStatus.InProduction });
    // In production only the release estimate can move (GR-27, P07).
    const res = await patch(auth, done.id, { description: 'late edit' }).expect(409);
    expect(res.body).toMatchObject({ error: 'field_locked', fields: ['description'] });
    await request(server())
      .post(`/api/projects/${done.id}/artwork/upload-url`)
      .set('Authorization', auth)
      .send({ mime: 'image/png', sizeBytes: 100 })
      .expect(409);
    expect((await check(auth, done.id).expect(200)).body).toEqual({ ready: false, reasons: [] });
    await request(server())
      .delete(`/api/projects/${done.id}`)
      .set('Authorization', auth)
      .expect(409);

    // in_production still counts as active: no new project yet.
    expect((await create(auth, {}).expect(409)).body.projectId).toBe(done.id);
    await db.getRepository(Project).update(done.id, { status: ProjectStatus.Released });
    const draft = await create(auth, {}).expect(201);
    await request(server())
      .delete(`/api/projects/${draft.body.id}`)
      .set('Authorization', auth)
      .expect(204);
    await request(server())
      .get(`/api/projects/${draft.body.id}`)
      .set('Authorization', auth)
      .expect(404);
  });

  it('artwork: checks the bytes and refuses keys from another project', async () => {
    const { auth, id } = await fullDraft();
    const other = await fullDraft();
    const theirs = await uploadArtwork(other.auth, `/api/projects/${other.id}`);
    const res = await request(server())
      .post(`/api/projects/${id}/artwork`)
      .set('Authorization', auth)
      .send({ key: theirs })
      .expect(422);
    expect(res.body.error).toBe('not_your_upload');

    // Not an image: rejected and deleted.
    const start = await request(server())
      .post(`/api/projects/${id}/artwork/upload-url`)
      .set('Authorization', auth)
      .send({ mime: 'image/png', sizeBytes: 11 })
      .expect(201);
    await fetch(start.body.upload.url, {
      method: 'PUT',
      headers: start.body.upload.headers,
      body: new TextEncoder().encode('hello world'),
    });
    const bad = await request(server())
      .post(`/api/projects/${id}/artwork`)
      .set('Authorization', auth)
      .send({ key: start.body.key })
      .expect(422);
    expect(bad.body.error).toBe('file_type_mismatch');

    await request(server())
      .post(`/api/projects/${id}/artwork/upload-url`)
      .set('Authorization', auth)
      .send({ mime: 'image/gif', sizeBytes: 100 })
      .expect(400);
    await request(server())
      .post(`/api/projects/${id}/artwork/upload-url`)
      .set('Authorization', auth)
      .send({ mime: 'image/png', sizeBytes: 10 * 1024 * 1024 + 1 })
      .expect(400);

    // Role artwork works the same way.
    const role = await addRole(auth, id, fullRole).expect(201);
    const roleKey = await uploadArtwork(auth, `/api/roles/${role.body.id}`);
    const withArt = await request(server())
      .post(`/api/roles/${role.body.id}/artwork`)
      .set('Authorization', auth)
      .send({ key: roleKey })
      .expect(200);
    expect(withArt.body.artworkUrl).toContain(roleKey);
  });

  it('another creator’s project answers 404 everywhere', async () => {
    const { id } = await fullDraft();
    const stranger = await signedIn();
    await request(server())
      .get(`/api/projects/${id}`)
      .set('Authorization', stranger.auth)
      .expect(404);
    await patch(stranger.auth, id, { title: 'mine now' }).expect(404);
    await check(stranger.auth, id).expect(404);
    await publish(stranger.auth, id).expect(404);
    await request(server())
      .delete(`/api/projects/${id}`)
      .set('Authorization', stranger.auth)
      .expect(404);
    await request(server())
      .post(`/api/projects/${id}/artwork/upload-url`)
      .set('Authorization', stranger.auth)
      .send({ mime: 'image/png', sizeBytes: 100 })
      .expect(404);
    await request(server()).post('/api/projects').send({}).expect(401);
  });

  it('adding spots stops at 500 per role', async () => {
    const { auth, id } = await fullDraft();
    const role = await addRole(auth, id, { ...fullRole, totalSpots: 450 }).expect(201);
    await publish(auth, id).expect(200);
    const res = await request(server())
      .post(`/api/roles/${role.body.id}/spots`)
      .set('Authorization', auth)
      .send({ count: 51 })
      .expect(409);
    expect(res.body).toMatchObject({ error: 'spots_limit', max: 500 });
    await request(server())
      .post(`/api/roles/${role.body.id}/spots`)
      .set('Authorization', auth)
      .send({ count: 50 })
      .expect(200);
  });
});
