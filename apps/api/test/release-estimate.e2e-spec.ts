import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { MaterialsStatus, PaymentStatus, ProjectStatus, SpotState } from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Project } from '../src/modules/projects/entities/project.entity';
import type { Role } from '../src/modules/roles/entities/role.entity';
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

/** `YYYY-MM`, n months from now (UTC). */
function monthFromNow(n: number) {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}

// GR-36: CM06, change the release estimate of a live project with a note to the cast.
describe('release estimate changes (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let outbox: PreviewEmailProvider['outbox'];

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();
  const runOutbox = () => app.get(EmailOutboxJob).run(500);

  async function live(overrides: Partial<Project> = {}) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.InProduction,
      publishedAt: new Date(),
      closedAt: new Date(),
      title: `Heist ${uniq()}`,
      releaseEstimateOriginal: `${monthFromNow(2)}-01`,
      releaseEstimateCurrent: `${monthFromNow(2)}-01`,
      ...overrides,
    });
    const role = await makeRole(db, project.id, {
      name: `Night Porter ${uniq()}`,
      priceCents: 2500,
      totalSpots: 3,
    });
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    return { creator, project, role, auth };
  }

  async function castMember(
    role: Role,
    spotNumber: number,
    paymentStatus: PaymentStatus = PaymentStatus.Paid,
  ) {
    const spot = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id, spotNumber });
    const email = `${uniq('fan')}@test.local`;
    const participant = await makeCompleteParticipant(db, role, email);
    const order = await occupySpot(db, role, spot, SpotState.Sold);
    await db
      .getRepository(Order)
      .update(order.id, { participantId: participant.id, paymentStatus });
    await db
      .getRepository(Participant)
      .update(participant.id, { orderId: order.id, materialsStatus: MaterialsStatus.Submitted });
    return { email, participant, order };
  }

  const change = (auth: string, projectId: string, body: unknown) =>
    request(server())
      .post(`/api/projects/${projectId}/release-estimate`)
      .set('Authorization', auth)
      .send(body as object);
  const history = (auth: string, projectId: string) =>
    request(server())
      .get(`/api/projects/${projectId}/release-estimate/changes`)
      .set('Authorization', auth);
  const p07 = (to: string) => outbox.filter((m) => m.to === to && m.template === 'P07');

  it('moves only the current estimate, keeps the history and tells each cast member once', async () => {
    const s = await live();
    const fan = await castMember(s.role, 1);
    const original = monthFromNow(2);

    const first = await change(s.auth, s.project.id, {
      releaseEstimate: monthFromNow(4),
      note: '  We are adding a rooftop scene.  ',
    }).expect(200);
    expect(first.body).toMatchObject({
      releaseEstimate: monthFromNow(4),
      releaseEstimateOriginal: original,
    });
    await runOutbox();
    await change(s.auth, s.project.id, {
      releaseEstimate: monthFromNow(3),
      note: 'Good news, the edit went faster.',
    }).expect(200);
    await runOutbox();
    await runOutbox();

    const row = await db.getRepository(Project).findOneByOrFail({ id: s.project.id });
    expect(row.releaseEstimateOriginal?.slice(0, 7)).toBe(original);
    expect(row.releaseEstimateCurrent?.slice(0, 7)).toBe(monthFromNow(3));

    const list = (await history(s.auth, s.project.id).expect(200)).body;
    expect(list).toEqual([
      expect.objectContaining({
        from: monthFromNow(4),
        to: monthFromNow(3),
        note: 'Good news, the edit went faster.',
      }),
      expect.objectContaining({
        from: original,
        to: monthFromNow(4),
        note: 'We are adding a rooftop scene.',
      }),
    ]);

    // One P07 per change for the fan, each with its own note, never the role name.
    const mails = p07(fan.email);
    expect(mails).toHaveLength(2);
    expect(mails[0].text).toContain('We are adding a rooftop scene.');
    expect(mails[1].text).toContain('Good news, the edit went faster.');
    for (const m of mails) expect(m.text).not.toContain(s.role.name);
  });

  it('tells the cast again when the estimate moves back to an earlier month', async () => {
    const s = await live();
    const fan = await castMember(s.role, 1);
    await change(s.auth, s.project.id, { releaseEstimate: monthFromNow(5), note: 'Delay.' }).expect(
      200,
    );
    await runOutbox();
    await change(s.auth, s.project.id, {
      releaseEstimate: monthFromNow(2),
      note: 'Back on the first date.',
    }).expect(200);
    await runOutbox();
    await change(s.auth, s.project.id, {
      releaseEstimate: monthFromNow(5),
      note: 'Delay again.',
    }).expect(200);
    await runOutbox();
    const notes = p07(fan.email).map((m) => m.text);
    expect(notes).toHaveLength(3);
    expect(notes[2]).toContain('Delay again.');
  });

  it('emails only the latest estimate when it moves several times before the outbox runs', async () => {
    const s = await live();
    const fan = await castMember(s.role, 1);
    for (const [n, note] of [
      [4, 'first'],
      [6, 'second'],
      [4, 'third'],
    ] as const) {
      await change(s.auth, s.project.id, { releaseEstimate: monthFromNow(n), note }).expect(200);
    }
    await runOutbox();
    await runOutbox();
    const mails = p07(fan.email);
    expect(mails).toHaveLength(1);
    expect(mails[0].text).toContain('third');
  });

  it('confirms every change to the creator (C-E14), once each, even ones a later change superseded', async () => {
    const s = await live();
    await castMember(s.role, 1);
    const [{ email: creatorEmail }]: { email: string }[] = await db.query(
      `SELECT u."email" FROM "users" u JOIN "creators" c ON c."user_id" = u."id" WHERE c."id" = $1`,
      [s.creator.id],
    );
    for (const [n, note] of [
      [4, 'Adding a rooftop scene.'],
      [6, 'Reshoots.'],
    ] as const) {
      await change(s.auth, s.project.id, { releaseEstimate: monthFromNow(n), note }).expect(200);
    }
    await runOutbox();
    await runOutbox();
    const mails = outbox.filter((m) => m.to === creatorEmail && m.template === 'C-E14');
    expect(mails).toHaveLength(2);
    expect(mails.map((m) => m.subject)).toEqual([
      `Release estimate updated for ${s.project.title}`,
      `Release estimate updated for ${s.project.title}`,
    ]);
    expect(mails[0].text).toContain('Adding a rooftop scene.');
    expect(mails[1].text).toContain('Reshoots.');
    expect(mails[1].text).toContain('/studio/projects/');
    // The cast only hears the latest one.
    expect(
      outbox.filter((m) => m.template === 'P07' && m.text.includes('Adding a rooftop')),
    ).toHaveLength(0);
    const keys: { key: string }[] = await db.query(
      `SELECT "idempotency_key" AS "key" FROM "email_events" WHERE "idempotency_key" LIKE 'estimate:%:C-E14'
          AND "idempotency_key" = ANY(SELECT 'estimate:' || id || ':C-E14' FROM release_estimate_changes WHERE project_id = $1)`,
      [s.project.id],
    );
    expect(keys).toHaveLength(2);
  });

  it('skips fans owed a refund and unpaid orders', async () => {
    const s = await live();
    const paid = await castMember(s.role, 1);
    const refunded = await castMember(s.role, 2, PaymentStatus.Refunded);
    const pending = await castMember(s.role, 3, PaymentStatus.Pending);
    await change(s.auth, s.project.id, { releaseEstimate: monthFromNow(5), note: 'Moved.' }).expect(
      200,
    );
    await runOutbox();
    expect(p07(paid.email)).toHaveLength(1);
    expect(p07(refunded.email)).toHaveLength(0);
    expect(p07(pending.email)).toHaveLength(0);
  });

  it('serialises concurrent changes: the history is one unbroken chain', async () => {
    const s = await live();
    const months = [3, 4, 5, 6, 7, 8].map(monthFromNow);
    const answers = await Promise.all(
      months.map((m) => change(s.auth, s.project.id, { releaseEstimate: m, note: `to ${m}` })),
    );
    expect(answers.every((r) => r.status === 200)).toBe(true);
    const list = (await history(s.auth, s.project.id).expect(200)).body as {
      from: string | null;
      to: string;
    }[];
    expect(list).toHaveLength(months.length);
    // Oldest first: each change starts where the previous one ended.
    const chain = [...list].reverse();
    expect(chain[0].from).toBe(monthFromNow(2));
    for (let i = 1; i < chain.length; i += 1) expect(chain[i].from).toBe(chain[i - 1].to);
    const row = await db.getRepository(Project).findOneByOrFail({ id: s.project.id });
    expect(row.releaseEstimateCurrent?.slice(0, 7)).toBe(chain.at(-1)!.to);
    expect(row.releaseEstimateOriginal?.slice(0, 7)).toBe(monthFromNow(2));
  });

  it('works while casting is open and refuses drafts, released and cancelled projects', async () => {
    const open = await live({ status: ProjectStatus.CastingOpen, closedAt: null, closesAt: null });
    await change(open.auth, open.project.id, {
      releaseEstimate: monthFromNow(5),
      note: 'Moved.',
    }).expect(200);
    for (const status of [ProjectStatus.Draft, ProjectStatus.Released, ProjectStatus.Cancelled]) {
      const s = await live({ status });
      const res = await change(s.auth, s.project.id, {
        releaseEstimate: monthFromNow(5),
        note: 'Moved.',
      }).expect(409);
      expect(res.body).toMatchObject({ error: 'project_not_editable', status });
      expect((await history(s.auth, s.project.id).expect(200)).body).toEqual([]);
    }
  });

  it('refuses bad months and notes without changing anything', async () => {
    const s = await live({ closesAt: new Date(Date.now() + 120 * 24 * 3600_000) });
    const cases: [unknown, number, Record<string, unknown>?][] = [
      [{ releaseEstimate: monthFromNow(2), note: 'Same.' }, 422, { error: 'estimate_unchanged' }],
      [{ releaseEstimate: monthFromNow(-1), note: 'Past.' }, 422, { field: 'releaseEstimate' }],
      // Before casting closes (closes in about 4 months).
      [{ releaseEstimate: monthFromNow(3), note: 'Early.' }, 422, { field: 'releaseEstimate' }],
      [{ releaseEstimate: monthFromNow(8), note: '   \n\t ' }, 422, { field: 'note' }],
      [{ releaseEstimate: monthFromNow(8), note: '' }, 422, { field: 'note' }],
      [{ releaseEstimate: monthFromNow(8), note: 'x'.repeat(501) }, 400],
      [{ releaseEstimate: monthFromNow(8) }, 400],
      [{ releaseEstimate: monthFromNow(8), note: ['a'] }, 400],
      [{ note: 'No month.' }, 400],
      [{ releaseEstimate: null, note: 'Null.' }, 400],
      [{ releaseEstimate: '2027-13', note: 'Bad.' }, 400],
      [{ releaseEstimate: '2027-00', note: 'Bad.' }, 400],
      [{ releaseEstimate: '2027-3', note: 'Bad.' }, 400],
      [{ releaseEstimate: '2027-03-01', note: 'Bad.' }, 400],
      [{ releaseEstimate: ' 2027-03', note: 'Bad.' }, 400],
      [{ releaseEstimate: 202703, note: 'Bad.' }, 400],
      [[], 400],
    ];
    for (const [body, status, match] of cases) {
      const res = await change(s.auth, s.project.id, body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(status);
      if (match) expect(res.body).toMatchObject(match);
    }
    // A 500-character note is fine.
    await change(s.auth, s.project.id, {
      releaseEstimate: monthFromNow(8),
      note: 'y'.repeat(500),
    }).expect(200);
    expect((await history(s.auth, s.project.id).expect(200)).body).toHaveLength(1);
  });

  it('refuses a note that names the role of a claimed mystery gift', async () => {
    const s = await live();
    const gift = await castMember(s.role, 1);
    await db.getRepository(Order).update(gift.order.id, { isGift: true });
    await db.query(
      `INSERT INTO gifts (order_id, claim_status, claimed_at) VALUES ($1, 'claimed', now())`,
      [gift.order.id],
    );
    const res = await change(s.auth, s.project.id, {
      releaseEstimate: monthFromNow(5),
      note: `The ${s.role.name.toLowerCase()} scene needs a reshoot.`,
    }).expect(422);
    expect(res.body.error).toBe('names_mystery_role');
    const row = await db.getRepository(Project).findOneByOrFail({ id: s.project.id });
    expect(row.releaseEstimateCurrent?.slice(0, 7)).toBe(monthFromNow(2));
    expect((await history(s.auth, s.project.id).expect(200)).body).toEqual([]);
  });

  it("answers 404 for another creator's project and 401 without a session", async () => {
    const s = await live();
    const other = await live();
    await change(other.auth, s.project.id, {
      releaseEstimate: monthFromNow(5),
      note: 'Mine now.',
    }).expect(404);
    await history(other.auth, s.project.id).expect(404);
    await request(server())
      .post(`/api/projects/${s.project.id}/release-estimate`)
      .send({ releaseEstimate: monthFromNow(5), note: 'Anon.' })
      .expect(401);
    await request(server())
      .get(`/api/projects/${s.project.id}/release-estimate/changes`)
      .expect(401);
    await change(s.auth, 'not-a-uuid', { releaseEstimate: monthFromNow(5), note: 'x' }).expect(400);
    const row = await db.getRepository(Project).findOneByOrFail({ id: s.project.id });
    expect(row.releaseEstimateCurrent?.slice(0, 7)).toBe(monthFromNow(2));
  });

  it('records a PATCH change of a live estimate in the same history', async () => {
    const s = await live();
    await request(server())
      .patch(`/api/projects/${s.project.id}`)
      .set('Authorization', s.auth)
      .send({ releaseEstimate: monthFromNow(6), estimateChangeReason: 'Via the editor.' })
      .expect(200);
    expect((await history(s.auth, s.project.id).expect(200)).body).toEqual([
      expect.objectContaining({
        from: monthFromNow(2),
        to: monthFromNow(6),
        note: 'Via the editor.',
      }),
    ]);
  });
});
