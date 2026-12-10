import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { CreatorSlugHistory } from '../src/modules/creators/creator-slug-history.entity';
import { Creator } from '../src/modules/creators/creator.entity';
import { EmailProvider } from '../src/modules/emails/email.provider';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { StorageService } from '../src/modules/storage/storage.service';
import { accessTokenFor, makeCreator, uniq } from './fixtures';

// GR-7: creator profile setup with a unique public slug.
describe('creator profile (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let outbox: PreviewEmailProvider['outbox'];
  let png: Buffer;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
    png = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#ff9900' } })
      .png()
      .toBuffer();
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();

  async function signedIn(overrides: Partial<Creator> = {}) {
    const creator = await makeCreator(db, overrides);
    return { creator, auth: `Bearer ${await accessTokenFor(app, creator)}` };
  }
  const slug = () => `s${uniq('').slice(0, 8)}`;
  const save = (auth: string, body: object) =>
    request(server()).put('/api/creators/me/profile').set('Authorization', auth).send(body);
  const available = (auth: string, s: string) =>
    request(server()).get('/api/slug-available').query({ slug: s }).set('Authorization', auth);

  it('checks slug availability: invalid, reserved, taken, and your own', async () => {
    const { creator, auth } = await signedIn();
    const other = await signedIn();
    expect((await available(auth, 'ab').expect(200)).body).toEqual({
      slug: 'ab',
      available: false,
      reason: 'invalid',
    });
    expect((await available(auth, '1abc').expect(200)).body.reason).toBe('invalid');
    expect((await available(auth, 'support').expect(200)).body.reason).toBe('reserved');
    expect((await available(auth, other.creator.slug!).expect(200)).body.reason).toBe('taken');
    expect((await available(auth, creator.slug!).expect(200)).body.available).toBe(true);
    expect((await available(auth, slug()).expect(200)).body.available).toBe(true);
    await request(server()).get('/api/slug-available').query({ slug: 'abc' }).expect(401);
  });

  it('saves the profile and sends the welcome email once', async () => {
    const { creator, auth } = await signedIn({ profileCompletedAt: null });
    const s = slug();
    const res = await save(auth, {
      slug: ` ${s.toUpperCase()} `,
      displayName: ' Ada Films ',
      bio: 'Short films about night shifts.',
      links: [{ label: 'Instagram', url: 'https://instagram.com/ada' }],
    }).expect(200);
    expect(res.body).toMatchObject({
      id: creator.id,
      slug: s,
      displayName: 'Ada Films',
      bio: 'Short films about night shifts.',
      links: [{ label: 'Instagram', url: 'https://instagram.com/ada' }],
      avatarUrl: null,
      profileCompleted: true,
    });
    await save(auth, { slug: s, displayName: 'Ada Films 2' }).expect(200);
    const welcomes = outbox.filter((e) => e.idempotencyKey === `creator:${creator.id}:C-E04`);
    expect(welcomes).toHaveLength(1);
    expect(
      (
        await request(server())
          .get('/api/creators/me/profile')
          .set('Authorization', auth)
          .expect(200)
      ).body.displayName,
    ).toBe('Ada Films 2');
  });

  it('validates every field', async () => {
    const { auth } = await signedIn();
    const s = slug();
    expect((await save(auth, { slug: 'admin', displayName: 'A' }).expect(422)).body.error).toBe(
      'slug_reserved',
    );
    expect((await save(auth, { slug: '9lives', displayName: 'A' }).expect(422)).body.error).toBe(
      'slug_invalid',
    );
    await save(auth, { slug: s, displayName: '' }).expect(400);
    await save(auth, { slug: s, displayName: 'A', bio: 'x'.repeat(281) }).expect(400);
    await save(auth, {
      slug: s,
      displayName: 'A',
      links: Array.from({ length: 6 }, (_, i) => ({ label: `L${i}`, url: 'https://a.test' })),
    }).expect(400);
    await save(auth, {
      slug: s,
      displayName: 'A',
      links: [{ label: 'X', url: 'javascript:alert(1)' }],
    }).expect(400);
  });

  it('keeps an old slug for its creator only, and lets them take it back', async () => {
    const { creator, auth } = await signedIn();
    const first = creator.slug!;
    const second = slug();
    await save(auth, { slug: second, displayName: 'A' }).expect(200);
    expect(await db.getRepository(CreatorSlugHistory).findOneBy({ oldSlug: first })).toMatchObject({
      creatorId: creator.id,
    });

    const other = await signedIn();
    expect((await available(other.auth, first).expect(200)).body.reason).toBe('taken');
    expect((await save(other.auth, { slug: first, displayName: 'B' }).expect(409)).body.error).toBe(
      'slug_taken',
    );

    await save(auth, { slug: first, displayName: 'A' }).expect(200);
    expect(await db.getRepository(CreatorSlugHistory).findOneBy({ oldSlug: first })).toBeNull();
    expect(await db.getRepository(CreatorSlugHistory).findOneBy({ oldSlug: second })).toMatchObject(
      { creatorId: creator.id },
    );
  });

  it("registration never hands out another creator's old slug", async () => {
    const { creator, auth } = await signedIn();
    const old = creator.slug!;
    await save(auth, { slug: slug(), displayName: 'A' }).expect(200);
    const res = await request(server())
      .post('/api/auth/register')
      .send({
        email: `${uniq('reg')}@test.local`,
        password: 'correct horse battery staple',
        displayName: old,
        acceptTerms: true,
        acceptGuidelines: true,
      })
      .expect(201);
    const fresh = await db.getRepository(Creator).findOneByOrFail({ id: res.body.user.creator.id });
    expect(fresh.slug).not.toBe(old);
    expect(fresh.slug!.startsWith(`${old.slice(0, 23)}-`)).toBe(true);
  });

  it('two creators racing for the same slug: one wins, the other gets slug_taken', async () => {
    for (let round = 0; round < 5; round++) {
      const a = await signedIn();
      const b = await signedIn();
      const s = slug();
      const results = await Promise.all([
        save(a.auth, { slug: s, displayName: 'A' }),
        save(b.auth, { slug: s, displayName: 'B' }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)!.body.error).toBe('slug_taken');
      expect(await db.getRepository(Creator).countBy({ slug: s })).toBe(1);
    }
  });

  it('uploads an avatar to public assets and checks the bytes', async () => {
    const { creator, auth } = await signedIn();
    const start = await request(server())
      .post('/api/creators/me/avatar/upload-url')
      .set('Authorization', auth)
      .send({ mime: 'image/png', sizeBytes: png.length })
      .expect(201);
    expect(start.body.key).toMatch(new RegExp(`^pa/avatars/${creator.id}/`));
    const put = await fetch(start.body.upload.url, {
      method: 'PUT',
      headers: start.body.upload.headers,
      body: new Uint8Array(png),
    });
    expect(put.status).toBe(200);
    const done = await request(server())
      .post('/api/creators/me/avatar')
      .set('Authorization', auth)
      .send({ key: start.body.key })
      .expect(200);
    expect(done.body.avatarUrl).toContain(start.body.key);

    // Someone else's key, a fake file, too big or the wrong type are refused.
    const other = await signedIn();
    await request(server())
      .post('/api/creators/me/avatar')
      .set('Authorization', other.auth)
      .send({ key: start.body.key })
      .expect(422);
    await request(server())
      .post('/api/creators/me/avatar/upload-url')
      .set('Authorization', auth)
      .send({ mime: 'image/gif', sizeBytes: 10 })
      .expect(400);
    await request(server())
      .post('/api/creators/me/avatar/upload-url')
      .set('Authorization', auth)
      .send({ mime: 'image/png', sizeBytes: 6 * 1024 * 1024 })
      .expect(400);

    const fake = await request(server())
      .post('/api/creators/me/avatar/upload-url')
      .set('Authorization', auth)
      .send({ mime: 'image/png', sizeBytes: 11 })
      .expect(201);
    await fetch(fake.body.upload.url, {
      method: 'PUT',
      headers: fake.body.upload.headers,
      body: new Uint8Array(Buffer.from('not a photo')),
    });
    const bad = await request(server())
      .post('/api/creators/me/avatar')
      .set('Authorization', auth)
      .send({ key: fake.body.key })
      .expect(422);
    expect(bad.body.error).toBe('file_type_mismatch');
    expect(await app.get(StorageService).head('public', fake.body.key)).toBeNull();

    await request(server())
      .delete('/api/creators/me/avatar')
      .set('Authorization', auth)
      .expect(200);
    expect(await app.get(StorageService).head('public', start.body.key)).toBeNull();
  });
});
