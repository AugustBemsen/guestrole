import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { CONSENT_VERSION, ProjectStatus, SpotState } from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { CASTING_CONFIG, type CastingConfig } from '../src/modules/casting/casting.config';
import { CreatorSlugHistory } from '../src/modules/creators/creator-slug-history.entity';
import { Creator } from '../src/modules/creators/creator.entity';
import { Project } from '../src/modules/projects/entities/project.entity';
import { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { makeCreator, makeProject, makeRole, occupySpot, uniq } from './fixtures';

// GR-11: public casting page (F01), creator profile (F02) and role details (F03).
describe('public casting pages (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let config: CastingConfig;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    config = app.get(CASTING_CONFIG);
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();
  const get = (path: string) => request(server()).get(`/api/public/creators/${path}`);

  async function live(status: ProjectStatus = ProjectStatus.CastingOpen, overrides = {}) {
    const creator = await makeCreator(db, {
      bio: 'I make short films.',
      links: [{ label: 'YouTube', url: 'https://youtube.com/@x' }],
    });
    const project = await makeProject(db, creator.id, {
      status,
      publishedAt: new Date(),
      disclosures: { aiGeneration: true, modelTraining: true },
      ...overrides,
    });
    return { creator, project };
  }

  async function spotsOf(role: Role) {
    return db
      .getRepository(Spot)
      .find({ where: { roleId: role.id }, order: { spotNumber: 'ASC' } });
  }

  it('counts spots left: available plus expired holds, minus sold and live reservations', async () => {
    const { creator, project } = await live();
    const role = await makeRole(db, project.id, { totalSpots: 5, priceCents: 2500 });
    const [s1, s2, s3] = await spotsOf(role);
    await occupySpot(db, role, s1, SpotState.Sold);
    await occupySpot(db, role, s2, SpotState.Reserved);
    await occupySpot(db, role, s3, SpotState.Reserved);
    await db.getRepository(Spot).update(s3.id, { reservedUntil: new Date(Date.now() - 1000) });

    const res = await get(`${creator.slug}/projects/${project.shortId}`).expect(200);
    expect(res.headers['cache-control']).toBe('public, max-age=10');
    expect(res.body.roles).toEqual([
      expect.objectContaining({
        id: role.id,
        priceCents: 2500,
        currency: 'usd',
        totalSpots: 5,
        spotsLeft: 3, // s3 (expired hold), s4, s5
        soldOut: false,
        purchasable: true,
      }),
    ]);
    expect(res.body.project.variant).toBe('open');
  });

  it('F01 shows the creator, project and role cards, and nothing private', async () => {
    const { creator, project } = await live();
    await db.getRepository(Creator).update(creator.id, { avatarKey: `pa/avatars/${creator.id}/a` });
    await makeRole(db, project.id, { name: 'Barista', typeLabel: 'Speaking', totalSpots: 2 });
    const res = await get(`${creator.slug}/projects/${project.shortId}`).expect(200);
    expect(res.body.creator).toEqual({
      slug: creator.slug,
      displayName: creator.displayName,
      bio: 'I make short films.',
      links: [{ label: 'YouTube', url: 'https://youtube.com/@x' }],
      avatarUrl: expect.stringContaining(`pa/avatars/${creator.id}/a`),
    });
    expect(res.body.project).toEqual({
      shortId: project.shortId,
      title: project.title,
      type: 'film',
      description: project.description,
      artworkUrl: expect.stringContaining('pa/projects/'),
      variant: 'open',
      closesAt: project.closesAt!.toISOString(),
      releaseEstimate: '2027-03',
      releasedAt: null,
      disclosures: { aiGeneration: true, modelTraining: true },
    });
    expect(res.body.roles[0]).toMatchObject({
      name: 'Barista',
      typeLabel: 'Speaking',
      spotsLeft: 2,
    });
    const text = JSON.stringify(res.body);
    for (const secret of [
      'fan@test.local',
      'stripe',
      'avatarKey',
      'artworkKey',
      'userId',
      project.id,
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('F01 variants: sold out, closed, in production, released, cancelled; drafts are 404', async () => {
    const sold = await live();
    const role = await makeRole(db, sold.project.id, { totalSpots: 1 });
    await occupySpot(db, role, (await spotsOf(role))[0], SpotState.Sold);
    const soldOut = await get(`${sold.creator.slug}/projects/${sold.project.shortId}`).expect(200);
    expect(soldOut.body.project.variant).toBe('sold_out');
    expect(soldOut.body.roles[0]).toMatchObject({
      soldOut: true,
      purchasable: false,
      spotsLeft: 0,
    });

    // Past the closing time but before the deadline job runs: closed, no buying.
    const late = await live(ProjectStatus.CastingOpen, { closesAt: new Date(Date.now() - 1000) });
    await makeRole(db, late.project.id, { totalSpots: 2 });
    const closed = await get(`${late.creator.slug}/projects/${late.project.shortId}`).expect(200);
    expect(closed.body.project.variant).toBe('in_production');
    expect(closed.body.roles[0]).toMatchObject({ spotsLeft: 2, purchasable: false });

    for (const [status, variant] of [
      [ProjectStatus.InProduction, 'in_production'],
      [ProjectStatus.Released, 'released'],
      [ProjectStatus.Cancelled, 'cancelled'],
    ] as const) {
      const { creator, project } = await live(status, {
        releasedAt: status === ProjectStatus.Released ? new Date() : null,
        releaseUrl: 'https://youtube.com/watch?v=secret',
      });
      await makeRole(db, project.id, { totalSpots: 1 });
      const res = await get(`${creator.slug}/projects/${project.shortId}`).expect(200);
      expect(res.body.project.variant).toBe(variant);
      expect(res.body.roles[0].purchasable).toBe(false);
      // Q12 default: no public Watch Video link.
      expect(JSON.stringify(res.body)).not.toContain('watch?v=secret');
    }

    const draft = await live(ProjectStatus.Draft);
    await makeRole(db, draft.project.id);
    const notFound = await get(`${draft.creator.slug}/projects/${draft.project.shortId}`).expect(
      404,
    );
    expect(notFound.body.error).toBe('not_found');
  });

  it('unknown or mismatched slug, project or role answers 404', async () => {
    const { creator, project } = await live();
    const role = await makeRole(db, project.id);
    const other = await live();
    const otherRole = await makeRole(db, other.project.id);
    await get(`nobody-${uniq('').slice(0, 6)}`).expect(404);
    await get(`${creator.slug}/projects/AAAAAAAA`).expect(404);
    await get(`${creator.slug}/projects/${project.id}`).expect(404); // the uuid is not the public id
    await get(`${creator.slug}/projects/../etc`).expect(404);
    await get(`${other.creator.slug}/projects/${project.shortId}`).expect(404);
    await get(`${creator.slug}/projects/${project.shortId}/roles/${otherRole.id}`).expect(404);
    await get(`${creator.slug}/projects/${project.shortId}/roles/not-a-uuid`).expect(404);
    await db.getRepository(Role).softDelete(role.id);
    await get(`${creator.slug}/projects/${project.shortId}/roles/${role.id}`).expect(404);
    await db.getRepository(Creator).softDelete(other.creator.id);
    await get(`${other.creator.slug}`).expect(404);
  });

  it('F03 role page: snapshot, photo requirements, consent summary, gift behind the flag', async () => {
    const { creator, project } = await live();
    const role = await makeRole(db, project.id, {
      description: 'Regular at the counter.',
      promisedAppearance: 'One line in the cafe scene.',
      totalSpots: 2,
      consentVersion: CONSENT_VERSION,
      extras: [{ slot: 'extra_costume', label: 'In costume', kind: 'photo', required: true }],
    });
    const path = `${creator.slug}/projects/${project.shortId}/roles/${role.id}`;
    const res = await get(path).expect(200);
    expect(res.body.role).toMatchObject({
      id: role.id,
      description: 'Regular at the counter.',
      promisedAppearance: 'One line in the cafe scene.',
      spotsLeft: 2,
      purchasable: true,
      giftable: false,
      consent: {
        version: CONSENT_VERSION,
        items: ['age_18_plus', 'likeness', 'ai_disclosure', 'training', 'refund_policy'],
      },
    });
    expect(res.body.role.slots.map((s: { slot: string }) => s.slot)).toEqual([
      'photo_selfie',
      'photo_left',
      'photo_right',
      'photo_three_quarter',
      'photo_full_body',
      'extra_costume',
    ]);
    expect(res.body.project.shortId).toBe(project.shortId);

    config.giftsEnabled = true;
    try {
      expect((await get(path).expect(200)).body.role.giftable).toBe(true);
      // Never giftable when it can't be bought.
      await db.getRepository(Project).update(project.id, { status: ProjectStatus.InProduction });
      expect((await get(path).expect(200)).body.role).toMatchObject({
        giftable: false,
        purchasable: false,
      });
    } finally {
      config.giftsEnabled = false;
    }
  });

  it('F02 creator page: current project, released list, old slugs resolve', async () => {
    const { creator, project } = await live();
    await makeRole(db, project.id, { totalSpots: 1 });
    const older = await makeProject(db, creator.id, {
      status: ProjectStatus.Released,
      title: 'First film',
      releasedAt: new Date(Date.now() - 30 * 86_400_000),
    });
    const newer = await makeProject(db, creator.id, {
      status: ProjectStatus.Released,
      title: 'Second film',
      releasedAt: new Date(Date.now() - 86_400_000),
    });
    await makeProject(db, creator.id, { status: ProjectStatus.Cancelled, title: 'Cancelled one' });

    const res = await get(creator.slug!).expect(200);
    expect(res.body.creator.slug).toBe(creator.slug);
    expect(res.body.currentProject).toMatchObject({ shortId: project.shortId, variant: 'open' });
    expect(res.body.released.map((p: { shortId: string }) => p.shortId)).toEqual([
      newer.shortId,
      older.shortId,
    ]);
    expect(JSON.stringify(res.body)).not.toContain('Cancelled one');

    // The creator changed their slug: the old one still finds them, with the new slug to show.
    const old = creator.slug!;
    const fresh = `n${uniq('').slice(0, 8)}`;
    await db.getRepository(Creator).update(creator.id, { slug: fresh });
    await db.getRepository(CreatorSlugHistory).save({ oldSlug: old, creatorId: creator.id });
    expect((await get(old.toUpperCase()).expect(200)).body.creator.slug).toBe(fresh);
    const viaOld = await get(`${old}/projects/${project.shortId}`).expect(200);
    expect(viaOld.body.creator.slug).toBe(fresh);
  });

  it('a creator with no live project has no current project card', async () => {
    const { creator } = await live(ProjectStatus.Draft);
    const res = await get(creator.slug!).expect(200);
    expect(res.body).toMatchObject({ currentProject: null, released: [] });
  });
});
