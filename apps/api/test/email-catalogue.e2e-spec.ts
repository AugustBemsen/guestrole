import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import {
  ActionTokenPurpose,
  EmailStatus,
  MaterialsStatus,
  PaymentStatus,
  ProjectStatus,
  RefundReason,
  SpotState,
} from '@guestrole/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { ActionTokensService } from '../src/modules/auth/action-tokens.service';
import { EMAIL_CONFIG, type EmailConfig } from '../src/modules/emails/email.config';
import { EmailProvider } from '../src/modules/emails/email.provider';
import { EmailService } from '../src/modules/emails/email.service';
import { EmailOutboxJob, OUTBOX_ALERT_ATTEMPTS } from '../src/modules/emails/email-outbox.job';
import { EmailEvent } from '../src/modules/emails/entities/email-event.entity';
import type { PreviewEmailProvider } from '../src/modules/emails/preview.provider';
import { OrderEvent, ProjectEvent, recordEvent } from '../src/modules/events/domain-events';
import { DomainEvent } from '../src/modules/events/entities/domain-event.entity';
import { Order } from '../src/modules/orders/entities/order.entity';
import { Participant } from '../src/modules/orders/entities/participant.entity';
import { Refund } from '../src/modules/payments/entities/refund.entity';
import { RefundsService } from '../src/modules/payments/refunds.service';
import { requestRefund } from '../src/modules/payments/refunds';
import { Project } from '../src/modules/projects/entities/project.entity';
import { ProjectRemindersJob } from '../src/modules/projects/project-reminders.job';
import type { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { StripeGateway } from '../src/modules/stripe/stripe.gateway';
import { User } from '../src/modules/users/entities/user.entity';
import { FakeStripe } from './fake-stripe';
import {
  accessTokenFor,
  makeCompleteParticipant,
  makeCreator,
  makeProject,
  makeRole,
  occupySpot,
  uniq,
} from './fixtures';
import { sessionObject, signed, stripeEvent, testWebhookSecret } from './stripe-events';

const SECRET = testWebhookSecret();
const DAY = 24 * 3600_000;

// GR-27: the rest of the email catalogue, the policy gate and admin alerts. Each trigger: exactly one row.
describe('email catalogue (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let stripe: FakeStripe;
  let outbox: PreviewEmailProvider['outbox'];

  beforeAll(async () => {
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    outbox = (app.get(EmailProvider) as PreviewEmailProvider).outbox;
  });
  beforeEach(() => {
    stripe = new FakeStripe();
    stripe.install(app.get(StripeGateway));
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    await app.close();
  });

  const server = () => app.getHttpServer();
  const runOutbox = () => app.get(EmailOutboxJob).run(500);
  const rows = (idempotencyKey: string) => db.getRepository(EmailEvent).findBy({ idempotencyKey });
  const rowsLike = (prefix: string) =>
    db.query(`SELECT * FROM "email_events" WHERE "idempotency_key" LIKE $1`, [`${prefix}%`]);

  function deliver(event: object) {
    const { payload, header } = signed(event, SECRET);
    return request(server())
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', header)
      .send(payload);
  }

  /** A fan checks out and Stripe confirms the payment. */
  async function paidOrder(role: Role) {
    const participant = await makeCompleteParticipant(db, role, `${uniq('fan')}@test.local`);
    const { token } = await app
      .get(ActionTokensService)
      .issue(ActionTokenPurpose.ParticipantDraft, participant.id, 3600);
    const res = await request(server())
      .post('/api/checkout')
      .set('X-Participant-Token', token)
      .expect(200);
    const pi = uniq('pi_');
    stripe.charge(pi, role.priceCents);
    await deliver(
      stripeEvent(
        'checkout.session.completed',
        sessionObject(res.body.orderId, { payment_intent: pi }),
      ),
    ).expect(200);
    const order = await db.getRepository(Order).findOneByOrFail({ id: res.body.orderId });
    return { order, pi, email: participant.email!, participant };
  }

  async function liveRole(overrides: Partial<Project> = {}) {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      publishedAt: new Date(),
      title: `Heist ${uniq()}`,
      ...overrides,
    });
    const role = await makeRole(db, project.id, {
      name: `Secret Villain ${uniq()}`,
      priceCents: 2500,
      totalSpots: 3,
    });
    return { creator, project, role };
  }

  describe('policy gate', () => {
    it('records a policy-gated email as suppressed and never sends it until enabled', async () => {
      const key = `test:${uniq()}:G03`;
      const before = outbox.length;
      const data = {
        project: 'The Midnight Heist',
        policyText: 'Approved copy',
        supportEmail: 'support@guestrole.test',
      };
      const row = await app
        .get(EmailService)
        .send({ template: 'G03', to: 'buyer@test.local', idempotencyKey: key, data });
      expect(row.status).toBe(EmailStatus.Suppressed);
      expect(outbox.length).toBe(before);
      expect(await rows(key)).toHaveLength(1);

      const config = { ...app.get<EmailConfig>(EMAIL_CONFIG), policyGatedEnabled: true };
      const enabled = new EmailService(
        db.getRepository(EmailEvent),
        app.get(EmailProvider),
        config,
      );
      const key2 = `test:${uniq()}:G03`;
      const sent = await enabled.send({
        template: 'G03',
        to: 'buyer@test.local',
        idempotencyKey: key2,
        data,
      });
      expect(sent.status).toBe(EmailStatus.Sent);
    });
  });

  describe('admin alerts', () => {
    it('a failing webhook alerts once, however often Stripe retries it', async () => {
      const { role } = await liveRole();
      const { order, pi } = await paidOrder(role);
      vi.spyOn(app.get(RefundsService), 'onChargeRefunded').mockRejectedValue(new Error('boom'));
      const event = stripeEvent('charge.refunded', {
        id: `ch_for_${pi}`,
        object: 'charge',
        payment_intent: pi,
        amount_refunded: 2500,
      });
      await deliver(event).expect(500);
      await deliver(event).expect(500);
      const alerts = await rows(`alert:webhook_failed:stripe_event ${event.id}`);
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({ template: 'A-ALERT', status: EmailStatus.Sent });
      const mail = outbox.find((m) => m.idempotencyKey === alerts[0].idempotencyKey)!;
      expect(mail.text).toContain('charge.refunded: boom');
      expect(mail.text).not.toContain('@test.local');
      expect(order.id).toBeTruthy();
    });

    it('a failed refund sends X09 to the buyer (with the cast link) and alerts once', async () => {
      const { role } = await liveRole();
      const { order, email } = await paidOrder(role);
      await db.transaction((em) => requestRefund(em, order.id, RefundReason.ProjectCancelled));
      await app.get(RefundsService).processDue({ orderIds: [order.id] });
      const refund = await db.getRepository(Refund).findOneByOrFail({ orderId: order.id });
      const failed = stripeEvent('charge.refund.updated', {
        id: refund.stripeRefundId,
        object: 'refund',
        status: 'failed',
        failure_reason: 'expired_or_canceled_card',
      });
      await deliver(failed).expect(200);
      await runOutbox();
      await runOutbox();
      expect(await rows(`order:${order.id}:X09`)).toHaveLength(1);
      const x09 = outbox.filter((m) => m.to === email && m.template === 'X09');
      expect(x09).toHaveLength(1);
      expect(x09[0].text).toContain('/cast/');
      expect(await rows(`alert:refund_failed:order ${order.id}`)).toHaveLength(1);
    });

    it('a dispute and a late payment each alert once', async () => {
      const { role } = await liveRole();
      const { order, pi } = await paidOrder(role);
      stripe.dispute(pi);
      const dispute = stripeEvent('charge.dispute.created', {
        id: uniq('dp_'),
        object: 'dispute',
        payment_intent: pi,
        reason: 'fraudulent',
      });
      await deliver(dispute).expect(200);
      expect(await rows(`alert:dispute_opened:order ${order.id}`)).toHaveLength(1);

      const late = uniq('late');
      const { order: other } = await paidOrder(role);
      await db.transaction((em) =>
        recordEvent(em, OrderEvent.LatePayment, 'order', other.id, { note: late }),
      );
      await runOutbox();
      await runOutbox();
      expect(await rows(`alert:late_payment:order ${other.id}`)).toHaveLength(1);
    });

    it('an outbox event that keeps failing alerts once and never blocks the others', async () => {
      const { project } = await liveRole();
      const job = app.get(EmailOutboxJob);
      vi.spyOn(
        job as unknown as { estimateChanged: () => Promise<void> },
        'estimateChanged',
      ).mockRejectedValue(new Error('handler bug'));
      const bad = await db.transaction((em) =>
        recordEvent(em, ProjectEvent.EstimateChanged, 'project', project.id, { to: '2027-03' }),
      );
      for (let i = 0; i < OUTBOX_ALERT_ATTEMPTS + 2; i++) {
        // A healthy event in the same batch is still processed (one savepoint per event).
        const good = await db.transaction((em) =>
          recordEvent(em, ProjectEvent.DraftDeleted, 'project', project.id),
        );
        await job.run(500);
        expect(
          (await db.getRepository(DomainEvent).findOneByOrFail({ id: good.id })).processedAt,
        ).not.toBeNull();
      }
      const row = await db.getRepository(DomainEvent).findOneByOrFail({ id: bad.id });
      expect(row).toMatchObject({
        processedAt: null,
        attempts: OUTBOX_ALERT_ATTEMPTS + 2,
        lastError: 'handler bug',
      });
      expect(await rows(`alert:outbox_failed:domain_event ${bad.id}`)).toHaveLength(1);
      // Leave nothing failing behind for other specs.
      await db.getRepository(DomainEvent).update(bad.id, { processedAt: new Date() });
    });
  });

  describe('creator reminders', () => {
    it('C-E08: casting closes in 24 hours, once per closing time', async () => {
      const now = new Date();
      const soon = await liveRole({ closesAt: new Date(now.getTime() + 2 * 3600_000) });
      const later = await liveRole({ closesAt: new Date(now.getTime() + 30 * 3600_000) });
      await paidOrder(soon.role);
      const job = app.get(ProjectRemindersJob);
      await job.run(now);
      await job.run(now);
      const sent = await rowsLike(`project:${soon.project.id}:C-E08:closing:`);
      expect(sent).toHaveLength(1);
      expect(await rowsLike(`project:${later.project.id}:C-E08:`)).toHaveLength(0);
      const mail = outbox.find((m) => m.idempotencyKey === sent[0].idempotency_key)!;
      expect(mail.subject).toContain('closes soon');
      expect(mail.text).toContain('1 of 3 spots sold');

      // Extending casting gives a fresh notice once the new time is near.
      const extended = new Date(now.getTime() + 40 * 3600_000);
      await db.getRepository(Project).update(soon.project.id, { closesAt: extended });
      await job.run(new Date(extended.getTime() - 3600_000));
      expect(await rowsLike(`project:${soon.project.id}:C-E08:closing:`)).toHaveLength(2);
    });

    it('C-E09: every 30 days in production without a Cast Update', async () => {
      const now = new Date();
      const quiet = await liveRole({
        status: ProjectStatus.InProduction,
        closedAt: new Date(now.getTime() - 31 * DAY),
      });
      const recent = await liveRole({
        status: ProjectStatus.InProduction,
        closedAt: new Date(now.getTime() - 10 * DAY),
      });
      const updated = await liveRole({
        status: ProjectStatus.InProduction,
        closedAt: new Date(now.getTime() - 40 * DAY),
      });
      await db.query(
        `INSERT INTO "updates" ("project_id", "idempotency_key", "body", "status", "sent_at")
         VALUES ($1, gen_random_uuid(), 'Wrapped the chase scene', 'sent', $2)`,
        [updated.project.id, new Date(now.getTime() - 5 * DAY)],
      );
      const job = app.get(ProjectRemindersJob);
      await job.run(now);
      await job.run(now);
      expect(await rowsLike(`project:${quiet.project.id}:C-E09:`)).toHaveLength(1);
      expect(await rowsLike(`project:${recent.project.id}:C-E09:`)).toHaveLength(0);
      expect(await rowsLike(`project:${updated.project.id}:C-E09:`)).toHaveLength(0);
      // 30 days later, a second reminder.
      await job.run(new Date(now.getTime() + 30 * DAY));
      expect(await rowsLike(`project:${quiet.project.id}:C-E09:`)).toHaveLength(2);
    });
  });

  describe('P07 release estimate', () => {
    async function castMember(role: Role) {
      const spot = await db.getRepository(Spot).findOneByOrFail({ roleId: role.id, spotNumber: 1 });
      const email = `${uniq('fan')}@test.local`;
      const participant = await makeCompleteParticipant(db, role, email);
      const order = await occupySpot(db, role, spot, SpotState.Sold);
      await db
        .getRepository(Order)
        .update(order.id, { participantId: participant.id, paymentStatus: PaymentStatus.Paid });
      await db
        .getRepository(Participant)
        .update(participant.id, { orderId: order.id, materialsStatus: MaterialsStatus.Submitted });
      return { email, participant };
    }

    it('tells the cast once when a live project’s estimate moves, without the role name', async () => {
      const s = await liveRole({
        status: ProjectStatus.InProduction,
        closedAt: new Date(),
        releaseEstimateCurrent: '2027-02-01',
      });
      const fan = await castMember(s.role);
      const auth = `Bearer ${await accessTokenFor(app, s.creator)}`;
      const patch = (body: object) =>
        request(server())
          .patch(`/api/projects/${s.project.id}`)
          .set('Authorization', auth)
          .send(body);

      // In production only the estimate can change.
      expect((await patch({ description: 'new' }).expect(409)).body.fields).toEqual([
        'description',
      ]);
      await patch({ releaseEstimate: '2020-01' }).expect(422);
      await patch({
        releaseEstimate: '2027-04',
        estimateChangeReason: 'We are reshooting the chase scene.',
      }).expect(200);
      // Same value again: no new event.
      await patch({ releaseEstimate: '2027-04' }).expect(200);
      await runOutbox();
      await runOutbox();

      const [change] = await db.query<{ id: string }[]>(
        `SELECT id FROM release_estimate_changes WHERE project_id = $1`,
        [s.project.id],
      );
      const sent = await rows(`estimate:${change.id}:P07:${fan.participant.id}`);
      expect(sent).toHaveLength(1);
      const mail = outbox.filter((m) => m.to === fan.email && m.template === 'P07');
      expect(mail).toHaveLength(1);
      expect(mail[0].text).toContain('from February 2027 to April 2027');
      expect(mail[0].text).toContain('We are reshooting the chase scene.');
      expect(mail[0].text).toContain('/cast/');
      expect(mail[0].text).not.toContain(s.role.name);
      expect(
        (await db.getRepository(User).findOneByOrFail({ id: s.creator.userId })).email,
      ).toBeTruthy();
    });
  });
});
