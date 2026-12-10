import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  ActionTokenPurpose,
  MaterialAccessState,
  PaymentStatus,
  ProjectStatus,
  SpotState,
} from '@guestrole/shared';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { OrderEvent, recordEvent } from '../src/modules/events/domain-events';
import { Material } from '../src/modules/materials/entities/material.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { CastLinkService } from '../src/modules/participant-access/cast-link.service';
import { Project } from '../src/modules/projects/entities/project.entity';
import type { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import {
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
  uniq,
} from './fixtures';

const DAY = 24 * 3600 * 1000;

// GR-53: the fan's casting page behind a secure email link, /cast/{token}.
describe('fan casting page (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let outbox: PreviewEmailProvider['outbox'];
  let jpeg: Buffer;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
    jpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#2e86de' } })
      .jpeg()
      .toBuffer();
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();
  const runOutbox = () => app.get(EmailOutboxJob).run(500);

  /** A paid cast member: complete draft, sold spot, order linked both ways. */
  async function castMember(status: ProjectStatus = ProjectStatus.CastingOpen) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status,
      publishedAt: new Date(),
      title: 'Night Shift',
      releaseEstimateCurrent: '2027-03-01',
    });
    const role = await makeRole(db, project.id, {
      priceCents: 2500,
      totalSpots: 2,
      promisedAppearance: 'Seen at the bar',
    });
    const email = `${uniq('fan')}@test.local`;
    const participant = await makeCompleteParticipant(db, role, email);
    const order = await paidOrder(role, participant.id, email);
    return { creator, project, role, participant, order, email };
  }

  async function paidOrder(role: Role, participantId: string, buyerEmail: string) {
    const spot = await db.getRepository(Spot).findOneByOrFail({
      roleId: role.id,
      state: SpotState.Available,
    });
    const order = await occupySpot(db, role, spot, SpotState.Sold);
    await db.getRepository(Order).update(order.id, {
      participantId,
      buyerEmail,
      roleSnapshot: {
        roleId: role.id,
        projectId: role.projectId,
        name: role.name,
        typeLabel: null,
        description: null,
        promisedAppearance: role.promisedAppearance,
        priceCents: role.priceCents,
        currency: role.currency,
        projectTitle: 'Night Shift',
        creatorDisplayName: 'Test Creator',
        releaseEstimate: '2027-03-01',
      },
    });
    await db.getRepository(Participant).update(participantId, { orderId: order.id });
    await db
      .getRepository(Material)
      .update({ participantId }, { accessState: MaterialAccessState.Available });
    return db.getRepository(Order).findOneByOrFail({ id: order.id });
  }

  const linkFor = async (participantId: string) =>
    (await app.get(CastLinkService).issue(participantId)).token;

  const tokenFromEmail = (text: string) => {
    const match = /\/cast\/([A-Za-z0-9_-]+)/.exec(text);
    if (!match) throw new Error('no cast link in email');
    return match[1];
  };

  async function putFile(token: string, slot: string) {
    const res = await request(server())
      .post(`/api/cast/${token}/materials/upload-url`)
      .send({ slot, mime: 'image/jpeg', sizeBytes: jpeg.length })
      .expect(201);
    const put = await fetch(res.body.upload.url, {
      method: 'PUT',
      headers: res.body.upload.headers,
      body: new Uint8Array(jpeg),
    });
    expect(put.status).toBe(200);
    return res.body.materialId as string;
  }

  it('F01 carries a working casting link that shows only this fan’s casting', async () => {
    const { order, participant, email, role } = await castMember();
    await db.transaction((em) => recordEvent(em, OrderEvent.Paid, 'order', order.id));
    await runOutbox();
    const f01 = outbox.find((e) => e.to === email && e.template === 'F01');
    expect(f01).toBeDefined();
    const token = tokenFromEmail(f01!.text);

    const res = await request(server()).get(`/api/cast/${token}`).expect(200);
    expect(res.body).toMatchObject({
      participant: { id: participant.id, name: 'Test Fan' },
      order: { status: PaymentStatus.Paid, isGift: false },
      project: {
        title: 'Night Shift',
        status: ProjectStatus.CastingOpen,
        releaseEstimate: '2027-03-01',
        releaseUrl: null,
      },
      role: { id: role.id, promisedAppearance: 'Seen at the bar' },
      spotNumber: 1,
      updates: [],
      consent: { version: expect.any(String) },
      supportEmail: expect.stringContaining('@'),
    });
    // Nothing private leaks: no email, no storage keys.
    expect(JSON.stringify(res.body)).not.toContain(email);
    expect(JSON.stringify(res.body)).not.toContain('private/');

    const other = await castMember();
    const otherRes = await request(server())
      .get(`/api/cast/${await linkFor(other.participant.id)}`)
      .expect(200);
    expect(otherRes.body.participant.id).toBe(other.participant.id);
  });

  it('refuses unknown, revoked and long-ended links', async () => {
    await request(server()).get('/api/cast/not-a-real-token').expect(401);
    const { participant, project } = await castMember();
    const token = await linkFor(participant.id);
    await app.get(CastLinkService).revokeAll(participant.id);
    const revoked = await request(server()).get(`/api/cast/${token}`).expect(401);
    expect(revoked.body.error).toBe('link_invalid');

    const fresh = await linkFor(participant.id);
    await db.getRepository(Project).update(project.id, {
      status: ProjectStatus.Released,
      releasedAt: new Date(Date.now() - 5 * DAY),
    });
    await request(server()).get(`/api/cast/${fresh}`).expect(200);
    await db
      .getRepository(Project)
      .update(project.id, { releasedAt: new Date(Date.now() - 31 * DAY) });
    const gone = await request(server()).get(`/api/cast/${fresh}`).expect(410);
    expect(gone.body.error).toBe('link_expired');
  });

  it('a link for someone who never paid shows nothing', async () => {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, { status: ProjectStatus.CastingOpen });
    const role = await makeRole(db, project.id);
    const draft = await makeCompleteParticipant(db, role);
    const res = await request(server())
      .get(`/api/cast/${await linkFor(draft.id)}`)
      .expect(403);
    expect(res.body.error).toBe('not_cast');
  });

  it('adds an optional photo and replaces the selfie; the creator gets one C-E07', async () => {
    const { participant, creator } = await castMember();
    const token = await linkFor(participant.id);
    const before = await request(server()).get(`/api/cast/${token}/materials`).expect(200);
    expect(before.body.canChange).toBe(true);
    const selfie = before.body.slots.find((s: { slot: string }) => s.slot === 'photo_selfie');
    expect(selfie).toMatchObject({ required: true, material: { version: expect.any(Number) } });

    const oldSelfieId = selfie.material.id as string;
    const newSelfie = await putFile(token, 'photo_selfie');
    const confirmed = await request(server())
      .post(`/api/cast/${token}/materials/confirm`)
      .send({ materialId: newSelfie })
      .expect(200);
    expect(confirmed.body.version).toBe(selfie.material.version + 1);
    expect(
      (await db.getRepository(Material).findOneByOrFail({ id: oldSelfieId })).accessState,
    ).toBe(MaterialAccessState.Superseded);
    // Paid cast member: the new file is available to the creator straight away.
    expect((await db.getRepository(Material).findOneByOrFail({ id: newSelfie })).accessState).toBe(
      MaterialAccessState.Available,
    );

    const left = await putFile(token, 'photo_left');
    await request(server())
      .post(`/api/cast/${token}/materials/confirm`)
      .send({ materialId: left })
      .expect(200);
    // Confirming again is a no-op, not a second notice.
    await request(server())
      .post(`/api/cast/${token}/materials/confirm`)
      .send({ materialId: left })
      .expect(200);

    const after = await request(server()).get(`/api/cast/${token}/materials`).expect(200);
    const current = after.body.slots.find((s: { slot: string }) => s.slot === 'photo_selfie');
    expect(current.material.id).toBe(newSelfie);
    expect(current.material.previewUrl).toMatch(/^https?:\/\//);

    await runOutbox();
    const creatorEmails = outbox.filter(
      (e) =>
        e.template === 'C-E07' && e.idempotencyKey?.startsWith(`participant:${participant.id}`),
    );
    expect(creatorEmails).toHaveLength(1);
    expect(creatorEmails[0].text).toContain('photo_selfie');
    expect(creatorEmails[0].text).toContain('photo_left');
    expect(creatorEmails[0].to).toMatch(/@test\.local$/);
    void creator;
  });

  it('records one materials update when the same confirm is sent several times at once (GR-54)', async () => {
    const { participant } = await castMember();
    const token = await linkFor(participant.id);
    const id = await putFile(token, 'photo_right');
    const answers = await Promise.all(
      [1, 2, 3, 4].map(() =>
        request(server()).post(`/api/cast/${token}/materials/confirm`).send({ materialId: id }),
      ),
    );
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(new Set(answers.map((r) => r.body.version)).size).toBe(1);
    const [{ count }] = await db.query<{ count: string }[]>(
      `SELECT COUNT(*) AS count FROM domain_events
        WHERE type = 'participant.materials_updated' AND aggregate_id = $1
          AND payload->>'slot' = 'photo_right'`,
      [participant.id],
    );
    expect(Number(count)).toBe(1);
  });

  it('never touches another cast member’s files, and unknown slots are refused', async () => {
    const a = await castMember();
    const b = await castMember();
    const tokenA = await linkFor(a.participant.id);
    const tokenB = await linkFor(b.participant.id);
    const fileB = await putFile(tokenB, 'photo_left');
    await request(server())
      .post(`/api/cast/${tokenA}/materials/confirm`)
      .send({ materialId: fileB })
      .expect(404);
    const bad = await request(server())
      .post(`/api/cast/${tokenA}/materials/upload-url`)
      .send({ slot: 'photo_backstage', mime: 'image/jpeg', sizeBytes: 100 })
      .expect(422);
    expect(bad.body.error).toBe('unknown_slot');
  });

  it('locks materials once the project is released or the order refunded', async () => {
    const released = await castMember(ProjectStatus.Released);
    await db.getRepository(Project).update(released.project.id, { releasedAt: new Date() });
    const token = await linkFor(released.participant.id);
    expect(
      (await request(server()).get(`/api/cast/${token}/materials`).expect(200)).body.canChange,
    ).toBe(false);
    const res = await request(server())
      .post(`/api/cast/${token}/materials/upload-url`)
      .send({ slot: 'photo_left', mime: 'image/jpeg', sizeBytes: 100 })
      .expect(409);
    expect(res.body.error).toBe('materials_locked');

    const production = await castMember(ProjectStatus.InProduction);
    const prodToken = await linkFor(production.participant.id);
    await putFile(prodToken, 'photo_right');

    const refunded = await castMember();
    await db
      .getRepository(Order)
      .update(refunded.order.id, { paymentStatus: PaymentStatus.Refunded });
    const refundedToken = await linkFor(refunded.participant.id);
    await request(server()).get(`/api/cast/${refundedToken}`).expect(200);
    await request(server())
      .post(`/api/cast/${refundedToken}/materials/upload-url`)
      .send({ slot: 'photo_left', mime: 'image/jpeg', sizeBytes: 100 })
      .expect(409);
  });

  it('resend-link answers the same for known and unknown emails, and caps sends', async () => {
    const { email, participant } = await castMember();
    const known = await request(server())
      .post('/api/cast/resend-link')
      .send({ email: email.toUpperCase() })
      .expect(202);
    const unknown = await request(server())
      .post('/api/cast/resend-link')
      .send({ email: `${uniq('nobody')}@test.local` })
      .expect(202);
    expect(known.body).toEqual(unknown.body);
    await request(server()).post('/api/cast/resend-link').send({ email: 'nope' }).expect(400);

    await runOutbox();
    const links = outbox.filter((e) => e.to === email && e.template === 'F04');
    expect(links).toHaveLength(1);
    const res = await request(server())
      .get(`/api/cast/${tokenFromEmail(links[0].text)}`)
      .expect(200);
    expect(res.body.participant.id).toBe(participant.id);

    for (let i = 0; i < 4; i++) {
      await request(server()).post('/api/cast/resend-link').send({ email }).expect(202);
    }
    await runOutbox();
    expect(outbox.filter((e) => e.to === email && e.template === 'F04')).toHaveLength(3);
  });

  it('stores only a hash of the link token', async () => {
    const { participant } = await castMember();
    const token = await linkFor(participant.id);
    const rows: { token_hash: string }[] = await db.query(
      `SELECT "token_hash" FROM "action_tokens" WHERE "subject_id" = $1 AND "purpose" = $2`,
      [participant.id, ActionTokenPurpose.ParticipantAccess],
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.token_hash !== token && r.token_hash.length === 64)).toBe(true);
  });
});
