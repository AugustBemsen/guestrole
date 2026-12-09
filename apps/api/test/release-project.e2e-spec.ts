import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  GiftClaimStatus,
  MaterialsStatus,
  PaymentStatus,
  PayoutStatus,
  ProjectStatus,
  RELEASE_MESSAGE_MAX_LENGTH,
  ReplacementRequestStatus,
  REVIEW_WINDOW_DAYS,
  SpotState,
} from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { EmailOutboxJob } from '../src/modules/emails/email-outbox.job';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailEvent } from '../src/modules/emails/entities/email-event.entity';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { Gift } from '../src/modules/gifts/entities/gift.entity';
import { ReplacementRequest } from '../src/modules/materials/entities/replacement-request.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { CastLinkService } from '../src/modules/participant-access/cast-link.service';
import { PayoutEligibilityJob } from '../src/modules/payments/payout-eligibility.job';
import { Project } from '../src/modules/projects/entities/project.entity';
import { checkReleaseUrl } from '../src/modules/projects/project-release.service';
import type { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { User } from '../src/modules/users/entities/user.entity';
import {
  accessTokenFor,
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
  uniq,
} from './fixtures';

// GR-25: release (CM04), P09/P10/C-E10, payout eligibility after the review window.
describe('release a project (e2e)', () => {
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
  const sendOutbox = () => app.get(EmailOutboxJob).run(500);
  const mailsFor = (projectId: string) =>
    outbox.filter((m) => m.idempotencyKey.startsWith(`release:${projectId}:`));

  async function fan(
    role: Role,
    spotNumber: number,
    opts: { payment?: PaymentStatus; needsRefund?: boolean; gift?: GiftClaimStatus } = {},
  ) {
    const spot = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id, spotNumber });
    const email = `${uniq('fan')}@test.local`;
    const buyerEmail = opts.gift ? `${uniq('buyer')}@test.local` : email;
    const participant = await makeCompleteParticipant(db, role, email);
    const order = await occupySpot(db, role, spot, SpotState.Sold);
    await db.getRepository(Order).update(order.id, {
      participantId: participant.id,
      buyerEmail,
      isGift: !!opts.gift,
      paymentStatus: opts.payment ?? PaymentStatus.Paid,
      needsRefund: !!opts.needsRefund,
    });
    await db
      .getRepository(Participant)
      .update(participant.id, { orderId: order.id, materialsStatus: MaterialsStatus.Submitted });
    if (opts.gift)
      await db.getRepository(Gift).insert({ orderId: order.id, claimStatus: opts.gift });
    return { participant, order, email, buyerEmail };
  }

  /**
   * Villain: #1 paid, #2 claimed gift, #3 pending payment. Driver: #1 refunded, #2 unclaimed gift,
   * #3 late payment owed a refund.
   */
  async function setup(status: ProjectStatus = ProjectStatus.InProduction) {
    const creator = await makeCreator(db);
    const auth = `Bearer ${await accessTokenFor(app, creator)}`;
    const project = await makeProject(db, creator.id, { status, title: `Heist ${uniq()}` });
    const villain = await makeRole(db, project.id, { name: 'Secret Villain', totalSpots: 3 });
    const driver = await makeRole(db, project.id, { name: 'Getaway Driver', totalSpots: 3 });
    const v1 = await fan(villain, 1);
    const v2 = await fan(villain, 2, { gift: GiftClaimStatus.Claimed });
    const v3 = await fan(villain, 3, { payment: PaymentStatus.Pending });
    const d1 = await fan(driver, 1, { payment: PaymentStatus.Refunded });
    const d2 = await fan(driver, 2, { gift: GiftClaimStatus.Unclaimed });
    const d3 = await fan(driver, 3, { needsRefund: true });
    const base = `/api/projects/${project.id}/release`;
    return { creator, auth, project, villain, driver, v1, v2, v3, d1, d2, d3, base };
  }

  const release = (s: { auth: string; base: string }, body: Record<string, unknown>) =>
    request(server())
      .post(s.base)
      .set('Authorization', s.auth)
      .send({
        releaseUrl: 'https://www.youtube.com/watch?v=abc',
        confirmAppearances: true,
        ...body,
      });

  it('preview: who is emailed, unclaimed gifts and open replacements', async () => {
    const s = await setup();
    await db.getRepository(ReplacementRequest).insert({
      participantId: s.v1.participant.id,
      slots: ['photo_selfie'],
      materialIds: [],
      reason: 'Blurry',
      status: ReplacementRequestStatus.Open,
    });
    const res = await request(server()).get(s.base).set('Authorization', s.auth).expect(200);
    expect(res.body).toMatchObject({
      status: 'in_production',
      canRelease: true,
      castCount: 2,
      giftRecipients: 1,
      unclaimedGifts: 1,
      openReplacements: 1,
      reviewWindowDays: REVIEW_WINDOW_DAYS,
    });
    expect(res.body.knownHosts).toContain('youtube.com');
  });

  it('releases once: P09 to eligible cast, P10 to claimed gift buyers, C-E10; payouts scheduled', async () => {
    const s = await setup();
    await db.getRepository(ReplacementRequest).insert({
      participantId: s.v1.participant.id,
      slots: ['photo_selfie'],
      materialIds: [],
      reason: 'Blurry',
      status: ReplacementRequestStatus.Open,
    });
    await db
      .getRepository(Participant)
      .update(s.v1.participant.id, { materialsStatus: MaterialsStatus.ReplacementRequested });

    const res = await release(s, {
      releaseUrl: 'https://cdn.example.org/heist.mp4',
      message: '  Thank you all!  ',
    }).expect(200);
    expect(res.body).toMatchObject({
      status: 'released',
      releaseUrl: 'https://cdn.example.org/heist.mp4',
      releaseMessage: 'Thank you all!',
      hostKnown: false,
      changed: true,
    });

    // Double submit: nothing changes, nothing is sent twice.
    const again = await release(s, { releaseUrl: 'https://vimeo.com/1' }).expect(200);
    expect(again.body).toMatchObject({
      changed: false,
      releaseUrl: 'https://cdn.example.org/heist.mp4',
    });
    await sendOutbox();
    await sendOutbox();

    const mails = mailsFor(s.project.id);
    const p09 = mails.filter((m) => m.template === 'P09');
    expect(p09.map((m) => m.to).sort()).toEqual([s.v1.email, s.v2.email].sort());
    for (const m of p09) {
      expect(m.text).toMatch(/https:\/\/cdn\.example\.org\/heist\.mp4/);
      expect(m.text).toMatch(/Thank you all!/);
      expect(m.text).toMatch(/\/cast\//);
      expect(m.text).not.toMatch(/Secret Villain|Getaway Driver/);
    }
    const p10 = mails.filter((m) => m.template === 'P10');
    expect(p10.map((m) => m.to)).toEqual([s.v2.buyerEmail]);
    // Nothing about the recipient.
    expect(p10[0].text).not.toContain(s.v2.email);
    expect(p10[0].text).not.toMatch(/Secret Villain|Test Fan|\/cast\//);
    const creatorEmail = (await db.getRepository(User).findOneByOrFail({ id: s.creator.userId }))
      .email;
    const ce10 = mails.filter((m) => m.template === 'C-E10');
    expect(ce10.map((m) => m.to)).toEqual([creatorEmail]);
    expect(ce10[0].text).toMatch(/2 cast members/);
    expect(mails).toHaveLength(4);
    expect(
      await db
        .getRepository(EmailEvent)
        .createQueryBuilder('e')
        .where('e.idempotencyKey LIKE :k', { k: `release:${s.project.id}:%` })
        .getCount(),
    ).toBe(4);

    // Payouts: paid orders due after the review window; refunded and refund-owed orders never.
    const project = await db.getRepository(Project).findOneByOrFail({ id: s.project.id });
    const due = project.releasedAt!.getTime() + REVIEW_WINDOW_DAYS * 86_400_000;
    for (const o of [s.v1.order, s.v2.order]) {
      const row = await db.getRepository(Order).findOneByOrFail({ id: o.id });
      expect(row.eligibleAt!.getTime()).toBe(due);
    }
    for (const o of [s.v3.order, s.d1.order, s.d3.order]) {
      expect((await db.getRepository(Order).findOneByOrFail({ id: o.id })).eligibleAt).toBeNull();
    }

    // Materials are final: the open request closed, nobody flagged.
    expect(
      (
        await db
          .getRepository(ReplacementRequest)
          .findOneByOrFail({ participantId: s.v1.participant.id })
      ).status,
    ).toBe(ReplacementRequestStatus.Cancelled);
    expect(
      (await db.getRepository(Participant).findOneByOrFail({ id: s.v1.participant.id }))
        .materialsStatus,
    ).toBe(MaterialsStatus.Submitted);

    // The fan's casting page shows the released state.
    const token = (await app.get(CastLinkService).issue(s.v1.participant.id)).token;
    const details = await request(server()).get(`/api/cast/${token}`).expect(200);
    expect(details.body.project).toMatchObject({
      status: 'released',
      releaseUrl: 'https://cdn.example.org/heist.mp4',
      releaseMessage: 'Thank you all!',
    });

    // Home no longer shows it, and the creator can start a new project.
    const home = await request(server())
      .get('/api/creators/me/home')
      .set('Authorization', s.auth)
      .expect(200);
    expect(home.body.project).toBeNull();
    await request(server()).post('/api/projects').set('Authorization', s.auth).send({}).expect(201);
  });

  it('payout eligibility flips after the review window, never for refunded orders', async () => {
    const s = await setup();
    await release(s, {}).expect(200);
    const job = app.get(PayoutEligibilityJob);
    const releasedAt = (await db.getRepository(Project).findOneByOrFail({ id: s.project.id }))
      .releasedAt!;
    // A refund after release but before the window ends.
    await db.getRepository(Order).update(s.v2.order.id, { paymentStatus: PaymentStatus.Refunded });

    await job.run(new Date(releasedAt.getTime() + (REVIEW_WINDOW_DAYS - 1) * 86_400_000));
    expect(
      (await db.getRepository(Order).findOneByOrFail({ id: s.v1.order.id })).payoutStatus,
    ).toBe(PayoutStatus.Pending);
    await job.run(new Date(releasedAt.getTime() + REVIEW_WINDOW_DAYS * 86_400_000 + 1000));
    expect(
      (await db.getRepository(Order).findOneByOrFail({ id: s.v1.order.id })).payoutStatus,
    ).toBe(PayoutStatus.Eligible);
    for (const o of [s.v2.order, s.d1.order, s.d3.order]) {
      expect((await db.getRepository(Order).findOneByOrFail({ id: o.id })).payoutStatus).toBe(
        PayoutStatus.Pending,
      );
    }
    // Idempotent.
    expect(await job.run(new Date(releasedAt.getTime() + 30 * 86_400_000))).toBe(0);
  });

  it('refuses a project not in production, bad input and another creator', async () => {
    const open = await setup(ProjectStatus.CastingOpen);
    expect((await release(open, {}).expect(409)).body.error).toBe('InvalidTransition');
    expect(mailsFor(open.project.id)).toHaveLength(0);

    const s = await setup();
    for (const releaseUrl of [
      'http://youtube.com/watch?v=1',
      'javascript:alert(1)',
      'youtube.com/watch',
      'https://user:pw@vimeo.com/1',
      'https://localhost/video',
    ]) {
      expect((await release(s, { releaseUrl }).expect(422)).body.error).toBe('invalid_release_url');
    }
    await release(s, { confirmAppearances: false }).expect(400);
    await release(s, { confirmAppearances: 'true' }).expect(400);
    await release(s, { confirmAppearances: undefined }).expect(400);
    await release(s, { message: 'x'.repeat(RELEASE_MESSAGE_MAX_LENGTH + 1) }).expect(400);
    const stranger = await makeCreator(db);
    await request(server())
      .post(s.base)
      .set('Authorization', `Bearer ${await accessTokenFor(app, stranger)}`)
      .send({ releaseUrl: 'https://youtu.be/1', confirmAppearances: true })
      .expect(404);
    expect((await db.getRepository(Project).findOneByOrFail({ id: s.project.id })).status).toBe(
      ProjectStatus.InProduction,
    );
  });

  it('knows the video platforms and their subdomains', () => {
    expect(checkReleaseUrl('https://youtu.be/abc').hostKnown).toBe(true);
    expect(checkReleaseUrl('https://m.youtube.com/watch?v=1').hostKnown).toBe(true);
    expect(checkReleaseUrl('https://www.tiktok.com/@a/video/1').hostKnown).toBe(true);
    expect(checkReleaseUrl('https://notyoutube.com/x').hostKnown).toBe(false);
    expect(checkReleaseUrl('https://youtube.com.evil.io/x').hostKnown).toBe(false);
  });
});
