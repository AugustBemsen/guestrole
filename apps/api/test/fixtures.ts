import { randomUUID } from 'node:crypto';
import {
  CONSENT_VERSION,
  MaterialAccessState,
  PaymentStatus,
  ProjectStatus,
  REFUND_POLICY_VERSION,
  SpotState,
  STANDARD_PHOTO_SLOTS,
} from '@guestrole/shared';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { DataSource, type EntityManager } from 'typeorm';
import { Creator } from '../src/modules/creators/creator.entity';
import { Material } from '../src/modules/materials/entities/material.entity';
import { Consent } from '../src/modules/orders/entities/consent.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Project } from '../src/modules/projects/entities/project.entity';
import { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { User } from '../src/modules/users/entities/user.entity';

type Db = DataSource | EntityManager;

/** Unique, run-scoped values so e2e tests never collide with local data. */
export const uniq = (prefix = 't') => `${prefix}${randomUUID().slice(0, 8)}`;

export async function makeCreator(db: Db, overrides: Partial<Creator> = {}) {
  const user = await db.getRepository(User).save({
    email: `${uniq('u')}@test.local`,
    passwordHash: '!test',
    emailVerifiedAt: new Date(),
  });
  return db.getRepository(Creator).save({
    userId: user.id,
    slug: uniq('c'),
    displayName: 'Test Creator',
    stripeReady: true,
    ...overrides,
  });
}

export async function makeProject(db: Db, creatorId: string, overrides: Partial<Project> = {}) {
  return db.getRepository(Project).save({
    creatorId,
    status: ProjectStatus.Draft,
    type: 'film',
    title: 'Test Project',
    description: 'A test project.',
    artworkKey: `pa/projects/${randomUUID()}/${randomUUID()}`,
    disclosures: { aiGeneration: true, modelTraining: false },
    closesAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
    releaseEstimateOriginal: '2027-03-01',
    releaseEstimateCurrent: '2027-03-01',
    ...overrides,
  });
}

/** A role plus its spots (1..totalSpots). */
export async function makeRole(db: Db, projectId: string, overrides: Partial<Role> = {}) {
  const role = await db.getRepository(Role).save({
    projectId,
    name: 'Test Role',
    promisedAppearance: 'A background extra in the cafe scene.',
    priceCents: 1000,
    totalSpots: 1,
    ...overrides,
  });
  await db.getRepository(Spot).insert(
    Array.from({ length: role.totalSpots }, (_, i) => ({
      roleId: role.id,
      spotNumber: i + 1,
      state: SpotState.Available,
    })),
  );
  return role;
}

/** Puts an order on a spot and marks it reserved (30 min) or sold. */
export async function occupySpot(
  db: Db,
  role: Role,
  spot: Spot,
  state: typeof SpotState.Reserved | typeof SpotState.Sold,
) {
  const order = await db.getRepository(Order).save({
    roleId: role.id,
    spotId: spot.id,
    buyerName: 'Fan',
    buyerEmail: 'fan@test.local',
    roleSnapshot: {} as Order['roleSnapshot'],
    grossCents: role.priceCents,
    commissionCents: Math.round(role.priceCents / 10),
    paymentStatus: state === SpotState.Sold ? PaymentStatus.Paid : PaymentStatus.Pending,
  });
  await db.getRepository(Spot).update(spot.id, {
    state,
    orderId: order.id,
    reservedUntil: state === SpotState.Reserved ? new Date(Date.now() + 30 * 60_000) : null,
  });
  return order;
}

/** A Bearer access token for a fixture creator, without going through login. */
export async function accessTokenFor(app: INestApplication, creator: Creator): Promise<string> {
  const user = await app
    .get(DataSource)
    .getRepository(User)
    .findOneByOrFail({ id: creator.userId });
  return app
    .get(JwtService)
    .signAsync({ sub: user.id, cid: creator.id, sv: user.sessionVersion }, { expiresIn: 900 });
}

/** Uploads and confirms one file into a participant's slot, as the fan's browser does (GR-12/13). */
export async function uploadMaterial(
  app: INestApplication,
  token: string,
  slot: string,
  body: Buffer,
  mime = 'image/jpeg',
): Promise<string> {
  const server = app.getHttpServer();
  const res = await request(server)
    .post('/api/materials/uploads')
    .set('X-Participant-Token', token)
    .send({ slot, mime, sizeBytes: body.length });
  if (res.status !== 201)
    throw new Error(`upload ${slot}: ${res.status} ${JSON.stringify(res.body)}`);
  const put = await fetch(res.body.upload.url, {
    method: 'PUT',
    headers: res.body.upload.headers,
    body: new Uint8Array(body),
  });
  if (put.status !== 200) throw new Error(`PUT ${slot}: ${put.status}`);
  await request(server)
    .post(`/api/materials/${res.body.materialId}/confirm`)
    .set('X-Participant-Token', token)
    .expect(200);
  return res.body.materialId as string;
}

export const ALL_CONSENTS = {
  age18Plus: true,
  likeness: true,
  aiDisclosure: true,
  refundPolicy: true,
};

/**
 * A participant draft ready for checkout, written straight to the DB (selfie, optional angles
 * verified photos and full consent), so concurrency tests skip the uploads.
 */
export async function makeCompleteParticipant(
  db: Db,
  role: Role,
  email = `${uniq('fan')}@test.local`,
) {
  const participant = await db.getRepository(Participant).save({
    roleId: role.id,
    name: 'Test Fan',
    email,
  });
  await db.getRepository(Material).insert(
    STANDARD_PHOTO_SLOTS.map((s) => ({
      participantId: participant.id,
      slot: s.slot,
      objectKey: `private/test/${uniq()}`,
      mime: 'image/jpeg',
      sizeBytes: 1000,
      verifiedAt: new Date(),
      accessState: MaterialAccessState.PendingPayment,
    })),
  );
  const consent = await db.getRepository(Consent).save({
    participantId: participant.id,
    consentVersion: CONSENT_VERSION,
    scopes: { likeness: true, voice: false, training: false, aiDisclosure: true },
    age18Plus: true,
    acceptedRefundPolicyVersion: REFUND_POLICY_VERSION,
  });
  await db.getRepository(Participant).update(participant.id, { consentId: consent.id });
  return participant;
}
