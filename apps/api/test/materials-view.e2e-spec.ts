import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  ExportStatus,
  GiftClaimStatus,
  MaterialAccessState,
  MaterialsStatus,
  ProjectStatus,
  ReplacementRequestStatus,
  SpotState,
} from '@guestrole/shared';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromBuffer, type Entry } from 'yauzl';
import { createApp } from '../src/app';
import { Gift } from '../src/modules/gifts/entities/gift.entity';
import { Material } from '../src/modules/materials/entities/material.entity';
import { MaterialExport } from '../src/modules/materials/entities/material-export.entity';
import { ReplacementRequest } from '../src/modules/materials/entities/replacement-request.entity';
import { MaterialExportsService } from '../src/modules/materials/material-exports.service';
import { MediaService } from '../src/modules/materials/media.service';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Project } from '../src/modules/projects/entities/project.entity';
import type { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StorageService } from '../src/modules/storage/storage.service';
import {
  accessTokenFor,
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
  uniq,
} from './fixtures';

/** Entry name to contents of a ZIP. */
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

// GR-20: C14 cast materials, single and ZIP downloads.
describe('cast materials (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let storage: StorageService;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    storage = app.get(StorageService);
  });
  afterAll(() => app.close());
  const server = () => app.getHttpServer();

  /** Gives every material of the participant real bytes in the bucket (`{slot}-v{version}`). */
  async function storeBytes(participantId: string) {
    const rows = await db
      .getRepository(Material)
      .createQueryBuilder('m')
      .addSelect('m.objectKey')
      .where('m.participantId = :participantId', { participantId })
      .getMany();
    for (const m of rows) {
      await storage.put(
        'private',
        m.objectKey,
        Buffer.from(`${m.slot}-v${m.version}-${m.id}`),
        m.mime,
      );
    }
  }

  async function castMember(
    role: Role,
    spot: Spot,
    opts: { gift?: GiftClaimStatus; consent?: boolean; paid?: boolean; name?: string } = {},
  ) {
    const participant = await makeCompleteParticipant(db, role);
    await db.getRepository(Participant).update(participant.id, {
      name: opts.name ?? 'Ada Lovelace',
      ...(opts.consent === false ? { consentId: null } : {}),
    });
    const paid = opts.paid !== false;
    const order = await occupySpot(db, role, spot, paid ? SpotState.Sold : SpotState.Reserved);
    await db
      .getRepository(Order)
      .update(order.id, { participantId: participant.id, isGift: !!opts.gift });
    await db.getRepository(Participant).update(participant.id, {
      orderId: order.id,
      materialsStatus: MaterialsStatus.Submitted,
    });
    if (opts.gift)
      await db.getRepository(Gift).insert({ orderId: order.id, claimStatus: opts.gift });
    if (paid) {
      await db
        .getRepository(Material)
        .update({ participantId: participant.id }, { accessState: MaterialAccessState.Available });
    }
    await storeBytes(participant.id);
    return { participant, order };
  }

  async function setup() {
    const creator = await makeCreator(db);
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.InProduction,
      title: 'Midnight Heist',
    });
    const villain = await makeRole(db, project.id, { name: 'Villain', totalSpots: 4 });
    const hero = await makeRole(db, project.id, { name: 'Hero', totalSpots: 2 });
    const vSpots = await db
      .getRepository(Spot)
      .find({ where: { roleId: villain.id }, order: { spotNumber: 'ASC' } });
    const hSpots = await db
      .getRepository(Spot)
      .find({ where: { roleId: hero.id }, order: { spotNumber: 'ASC' } });

    // Villain #1: replaced the selfie after paying (v1 superseded, v2 new).
    const ada = await castMember(villain, vSpots[0]);
    const v1 = await db
      .getRepository(Material)
      .findOneByOrFail({ participantId: ada.participant.id, slot: 'photo_selfie' });
    await db.getRepository(Material).update(v1.id, { accessState: MaterialAccessState.Superseded });
    const v2 = await db.getRepository(Material).save({
      participantId: ada.participant.id,
      slot: 'photo_selfie',
      objectKey: `pm/test/${uniq()}`,
      mime: 'image/jpeg',
      sizeBytes: 10,
      verifiedAt: new Date(),
      version: 2,
      accessState: MaterialAccessState.Available,
      newForCreator: true,
    });
    await storeBytes(ada.participant.id);

    // Villain #2: only the selfie, and a replacement request open.
    const bob = await castMember(villain, vSpots[1], { name: 'Bob' });
    await db
      .getRepository(Material)
      .delete({ participantId: bob.participant.id, slot: 'photo_left' });
    await db
      .getRepository(ReplacementRequest)
      .insert({ participantId: bob.participant.id, status: ReplacementRequestStatus.Open });

    // Never visible: an unclaimed gift, a fan without consent, a fan who has not paid.
    const unclaimed = await castMember(villain, vSpots[2], { gift: GiftClaimStatus.Unclaimed });
    const noConsent = await castMember(villain, vSpots[3], { consent: false });
    const unpaid = await castMember(hero, hSpots[1], { paid: false });
    // Hero #1: a claimed gift.
    const gift = await castMember(hero, hSpots[0], {
      gift: GiftClaimStatus.Claimed,
      name: '  Grace  Hopper ',
    });

    return {
      creator,
      auth,
      project,
      villain,
      hero,
      ada,
      v1,
      v2,
      bob,
      unclaimed,
      noConsent,
      unpaid,
      gift,
    };
  }

  it('C14: grouped by role and spot, first names only, only paid consented cast and current files', async () => {
    const s = await setup();
    const res = await request(server())
      .get(`/api/projects/${s.project.id}/materials`)
      .set('Authorization', s.auth)
      .expect(200);
    const body = res.body;
    expect(JSON.stringify(body)).not.toMatch(/@|Lovelace|Hopper|objectKey|pm\/test/);
    expect(body.variant).toBe('outstanding');
    expect(body.counts).toEqual({ members: 3, outstanding: 1, files: 5 + 4 + 5, new: 1 });
    expect(body.roles.map((r: { name: string }) => r.name)).toEqual(['Villain', 'Hero']);
    const [villain, hero] = body.roles;
    expect(villain.members.map((m: { label: string }) => m.label)).toEqual([
      'Villain #1',
      'Villain #2',
    ]);
    expect(
      hero.members.map((m: { label: string; firstName: string; isGift: boolean }) => [
        m.label,
        m.firstName,
        m.isGift,
      ]),
    ).toEqual([['Hero #1', 'Grace', true]]);

    const ada = villain.members[0];
    expect(ada).toMatchObject({ firstName: 'Ada', outstanding: false, hasNew: true });
    expect(ada.slots[0]).toMatchObject({
      slot: 'photo_selfie',
      required: true,
      file: { id: s.v2.id, version: 2, isNew: true },
    });
    expect(ada.slots[0].file.fileName).toBe('villain-1-photo_selfie-v2.jpg');
    expect(ada.slots.some((x: { file: { id: string } | null }) => x.file?.id === s.v1.id)).toBe(
      false,
    );

    const bob = villain.members[1];
    expect(bob).toMatchObject({ openReplacement: true, outstanding: true, hasNew: false });
    // An optional photo not given: listed as not provided, not as an error.
    expect(bob.slots.find((x: { slot: string }) => x.slot === 'photo_left')).toMatchObject({
      required: false,
      file: null,
    });
  });

  it('variants: empty without paid cast; a cancelled project is closed; other creators see nothing', async () => {
    const s = await setup();
    const solo = await makeCreator(db);
    const soloAuth = `Bearer ${await accessTokenFor(app, solo)}`;
    const empty = await makeProject(db, solo.id, { status: ProjectStatus.InProduction });
    const res = await request(server())
      .get(`/api/projects/${empty.id}/materials`)
      .set('Authorization', soloAuth)
      .expect(200);
    expect(res.body).toMatchObject({ variant: 'empty', roles: [], counts: { members: 0 } });
    const nothing = await request(server())
      .post(`/api/projects/${empty.id}/materials/exports`)
      .set('Authorization', soloAuth)
      .send({})
      .expect(409);
    expect(nothing.body.error).toBe('nothing_to_export');

    const other = await makeCreator(db);
    const otherAuth = `Bearer ${await accessTokenFor(app, other)}`;
    await request(server())
      .get(`/api/projects/${s.project.id}/materials`)
      .set('Authorization', otherAuth)
      .expect(404);
    await request(server())
      .get(`/api/projects/${s.project.id}/materials/${s.v2.id}/download`)
      .set('Authorization', otherAuth)
      .expect(404);
    await request(server())
      .post(`/api/projects/${s.project.id}/materials/exports`)
      .set('Authorization', otherAuth)
      .send({})
      .expect(404);

    await db.getRepository(Project).update(s.project.id, { status: ProjectStatus.Cancelled });
    const closed = await request(server())
      .get(`/api/projects/${s.project.id}/materials`)
      .set('Authorization', s.auth)
      .expect(409);
    expect(closed.body.error).toBe('project_cancelled');
  });

  it('downloads one current file with its name and clears its New badge; never a hidden one', async () => {
    const s = await setup();
    const url = (id: string) => `/api/projects/${s.project.id}/materials/${id}/download`;
    const res = await request(server()).get(url(s.v2.id)).set('Authorization', s.auth).expect(200);
    expect(decodeURIComponent(res.body.url)).toContain(
      'attachment; filename="villain-1-photo_selfie-v2.jpg"',
    );
    const fetched = await fetch(res.body.url);
    expect(fetched.status).toBe(200);
    expect(await fetched.text()).toBe(`photo_selfie-v2-${s.v2.id}`);
    expect((await db.getRepository(Material).findOneByOrFail({ id: s.v2.id })).newForCreator).toBe(
      false,
    );

    const hidden = async (participantId: string) =>
      (await db.getRepository(Material).findOneByOrFail({ participantId, slot: 'photo_selfie' }))
        .id;
    await request(server()).get(url(s.v1.id)).set('Authorization', s.auth).expect(404); // superseded
    for (const p of [s.unclaimed, s.noConsent, s.unpaid]) {
      await request(server())
        .get(url(await hidden(p.participant.id)))
        .set('Authorization', s.auth)
        .expect(404);
    }
  });

  it('opening a card clears its New badges; a fan upload after payment is New', async () => {
    const s = await setup();
    const seen = await request(server())
      .post(`/api/projects/${s.project.id}/materials/cast/${s.ada.participant.id}/seen`)
      .set('Authorization', s.auth)
      .expect(200);
    expect(seen.body).toEqual({ cleared: 1 });
    await request(server())
      .post(`/api/projects/${s.project.id}/materials/cast/${s.unpaid.participant.id}/seen`)
      .set('Authorization', s.auth)
      .expect(404);

    // Bob adds his left profile through his cast link.
    const media = app.get(MediaService);
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#c33' } })
      .jpeg()
      .toBuffer();
    const { materialId } = await media.createUploadUrl({
      participantId: s.bob.participant.id,
      slot: 'photo_left',
      mime: 'image/jpeg',
      sizeBytes: jpeg.length,
    });
    const row = await db
      .getRepository(Material)
      .createQueryBuilder('m')
      .addSelect('m.objectKey')
      .where('m.id = :materialId', { materialId })
      .getOneOrFail();
    await storage.put('private', row.objectKey, jpeg, 'image/jpeg');
    await media.confirmUpload(materialId, s.bob.participant.id);
    const list = (
      await request(server())
        .get(`/api/projects/${s.project.id}/materials`)
        .set('Authorization', s.auth)
        .expect(200)
    ).body;
    const bob = list.roles[0].members[1];
    expect(bob.hasNew).toBe(true);
    const left = bob.slots.find((x: { slot: string }) => x.slot === 'photo_left');
    expect(left.file).toMatchObject({ id: materialId, isNew: true });
    expect(left.file.previewUrl).toMatch(/^http/);
    expect((await fetch(left.file.previewUrl)).status).toBe(200);
  });

  it('ZIP per project and per role: exactly the current versions, 15-minute link, deleted after 24 hours', async () => {
    const s = await setup();
    const exportsSvc = app.get(MaterialExportsService);
    const base = `/api/projects/${s.project.id}/materials/exports`;
    const started = await request(server())
      .post(base)
      .set('Authorization', s.auth)
      .send({})
      .expect(202);
    expect(started.body).toMatchObject({ status: 'pending', roleId: null, download: null });
    // Asking again while it is queued reuses it.
    expect(
      (await request(server()).post(base).set('Authorization', s.auth).send({}).expect(202)).body
        .id,
    ).toBe(started.body.id);

    while (await exportsSvc.buildNext()) {
      // drain the queue
    }
    const ready = (
      await request(server())
        .get(`${base}/${started.body.id}`)
        .set('Authorization', s.auth)
        .expect(200)
    ).body;
    expect(ready).toMatchObject({ status: 'ready', fileCount: 14 });
    expect(new Date(ready.download.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(
      15 * 60_000,
    );
    expect(new Date(ready.expiresAt).getTime() - Date.now()).toBeGreaterThan(23 * 3600_000);
    expect(ready.download.fileName).toBe('midnight-heist-materials.zip');
    const zip = await unzip(Buffer.from(await (await fetch(ready.download.url)).arrayBuffer()));
    const names = [...zip.keys()].sort();
    expect(names).toHaveLength(14);
    expect(names).toContain('villain/villain-1-photo_selfie-v2.jpg');
    expect(names).not.toContain('villain/villain-1-photo_selfie-v1.jpg');
    expect(names.filter((n) => n.startsWith('hero/'))).toHaveLength(5);
    expect(
      names.some(
        (n) =>
          n.startsWith('villain/villain-3') ||
          n.startsWith('villain/villain-4') ||
          n.startsWith('hero/hero-2'),
      ),
    ).toBe(false);
    expect(zip.get('villain/villain-1-photo_selfie-v2.jpg')!.toString()).toBe(
      `photo_selfie-v2-${s.v2.id}`,
    );

    // One role: flat names.
    const roleExport = await request(server())
      .post(base)
      .set('Authorization', s.auth)
      .send({ roleId: s.hero.id })
      .expect(202);
    await exportsSvc.buildNext();
    const heroZip = (
      await request(server())
        .get(`${base}/${roleExport.body.id}`)
        .set('Authorization', s.auth)
        .expect(200)
    ).body;
    expect(heroZip.download.fileName).toBe('midnight-heist-hero-materials.zip');
    const heroFiles = [
      ...(await unzip(Buffer.from(await (await fetch(heroZip.download.url)).arrayBuffer()))).keys(),
    ];
    expect(heroFiles.sort()).toEqual(
      ['photo_full_body', 'photo_left', 'photo_right', 'photo_selfie', 'photo_three_quarter']
        .map((x) => `hero-1-${x}-v1.jpg`)
        .sort(),
    );

    // 24 hours later the file is gone.
    const key = (
      await db
        .getRepository(MaterialExport)
        .createQueryBuilder('e')
        .addSelect('e.objectKey')
        .where('e.id = :id', { id: started.body.id })
        .getOneOrFail()
    ).objectKey!;
    await exportsSvc.deleteExpired(new Date(Date.now() + 25 * 3600_000));
    expect(await storage.head('private', key)).toBeNull();
    const gone = (
      await request(server())
        .get(`${base}/${started.body.id}`)
        .set('Authorization', s.auth)
        .expect(200)
    ).body;
    expect(gone).toMatchObject({ status: ExportStatus.Expired, download: null });

    // Another creator can't read the export.
    const other = await makeCreator(db);
    await request(server())
      .get(`${base}/${started.body.id}`)
      .set('Authorization', `Bearer ${await accessTokenFor(app, other)}`)
      .expect(404);
    await request(server())
      .post(base)
      .set('Authorization', s.auth)
      .send({ roleId: 'not-a-uuid' })
      .expect(400);
  });
});
