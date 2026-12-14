import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ActionTokenPurpose,
  GiftClaimStatus,
  CAST_LINK_TTL_SECONDS,
  MATERIALS_NOTICE_WINDOW_SECONDS,
  ORDER_VIEW_TTL_SECONDS,
  PaymentStatus,
  REVIEW_WINDOW_DAYS,
} from '@guestrole/shared';
import { DataSource, type EntityManager, IsNull } from 'typeorm';
import { Creator } from '../creators/creator.entity';
import { OrderEvent, ParticipantEvent, ProjectEvent } from '../events/domain-events';
import { DomainEvent } from '../events/entities/domain-event.entity';
import { ActionTokensService } from '../auth/action-tokens.service';
import { Order } from '../orders/entities/order.entity';
import { Participant } from '../orders/entities/participant.entity';
import { castingPagePath } from '../creators/slug';
import { castPath } from '../participant-access/cast-link.service';
import { EMAIL_CONFIG, type EmailConfig } from './email.config';
import { Gift } from '../gifts/entities/gift.entity';
import {
  claimPath,
  GIFT_TOKENS_CONFIG,
  type GiftTokensConfig,
  giftToken,
  managePath,
} from '../gifts/gift-tokens';
import { EmailEvent } from './entities/email-event.entity';
import { ReplacementRequest } from '../materials/entities/replacement-request.entity';
import { slotsForRole } from '../participants/completeness';
import { Role } from '../roles/entities/role.entity';
import { castingPath, orderRef } from '../payments/order-status.service';
import { Project } from '../projects/entities/project.entity';
import { User } from '../users/entities/user.entity';
import type { EmailTemplateId } from '@guestrole/emails';
import { EmailService, type SendEmailInput } from './email.service';
import { HeartbeatService } from '../ops/heartbeat.service';

/** An outbox event that failed this many times raises an admin alert (GR-27). */
export const OUTBOX_ALERT_ATTEMPTS = 5;
/** After this many failures the event is left for an admin (it stays unprocessed, with its last error). */
export const OUTBOX_MAX_ATTEMPTS = 20;

type Handler = (event: DomainEvent, em: EntityManager) => Promise<void>;

/**
 * Turns domain events (GR-5 outbox) into emails after their transaction has
 * committed. Rows are claimed with FOR UPDATE SKIP LOCKED, so several API
 * instances can run it. Sends are idempotent by key, so re-processing an
 * event after a crash never duplicates an email. This is the only outbox
 * consumer for now, so events without an email are marked processed too.
 */
@Injectable()
export class EmailOutboxJob {
  private readonly logger = new Logger(EmailOutboxJob.name);
  private readonly handlers: Partial<Record<string, Handler>> = {
    [ProjectEvent.Published]: (event, em) => this.castingLive(event, em),
    [ProjectEvent.CastingFinished]: (event, em) => this.castingFinished(event, em),
    [OrderEvent.Paid]: (event, em) => this.orderPaid(event, em),
    [OrderEvent.PaymentProcessing]: (event, em) => this.paymentProcessing(event, em),
    [OrderEvent.PaymentNotCompleted]: (event, em) => this.paymentNotCompleted(event, em),
    [ProjectEvent.Cancelled]: (event, em) => this.projectCancelled(event, em),
    [ProjectEvent.Released]: (event, em) => this.projectReleased(event, em),
    [OrderEvent.RefundInitiated]: (event, em) => this.refundInitiated(event, em),
    [OrderEvent.RefundConfirmed]: (event, em) => this.refundConfirmed(event, em),
    [OrderEvent.RefundFailed]: (event, em) => this.refundFailed(event, em),
    [OrderEvent.GiftLinksResent]: (event, em) => this.giftLinksResent(event, em),
    [OrderEvent.GiftLinksReissued]: (event, em) => this.giftLinksReissued(event, em),
    [OrderEvent.GiftClaimed]: (event, em) => this.giftClaimed(event, em),
    [OrderEvent.GiftMaterialsSubmitted]: (event, em) => this.giftMaterialsSubmitted(event, em),
    [ProjectEvent.EstimateChanged]: (event, em) => this.estimateChanged(event, em),
    [ParticipantEvent.MaterialsUpdated]: (event, em) => this.materialsUpdated(event, em),
    [ParticipantEvent.CastLinkRequested]: (event, em) => this.castLinkRequested(event, em),
    [ParticipantEvent.MaterialRejected]: (event, em) => this.materialRejected(event, em),
    [ParticipantEvent.ReplacementRequested]: (event, em) => this.replacementRequested(event, em),
    [ParticipantEvent.ReplacementReminder]: (event, em) => this.replacementReminder(event, em),
    [ParticipantEvent.ReplacementFulfilled]: (event, em) => this.replacementFulfilled(event, em),
    [OrderEvent.LatePayment]: (event) =>
      this.emails.alert(
        'late_payment',
        `order ${event.aggregateId}`,
        'Paid after the spot was gone; the refund job returns the money automatically.',
      ),
  };

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly emails: EmailService,
    private readonly tokens: ActionTokensService,
    @Inject(EMAIL_CONFIG) private readonly emailConfig: EmailConfig,
    @Inject(GIFT_TOKENS_CONFIG) private readonly giftTokens: GiftTokensConfig,
    private readonly heartbeats: HeartbeatService,
  ) {}

  @Cron(CronExpression.EVERY_10_SECONDS, { name: 'email-outbox' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.heartbeats.track('email-outbox', () => this.run());
  }

  async run(batch = 50): Promise<number> {
    const failures: { event: DomainEvent; message: string }[] = [];
    const processed = await this.dataSource.transaction(async (em) => {
      const events = await em
        .getRepository(DomainEvent)
        .createQueryBuilder('event')
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .where({ processedAt: IsNull() })
        .andWhere('event.attempts < :max', { max: OUTBOX_MAX_ATTEMPTS })
        .orderBy('event.createdAt', 'ASC')
        .limit(batch)
        .getMany();
      let done = 0;
      for (const event of events) {
        try {
          // A savepoint per event: one failing handler never aborts the batch's transaction.
          await em.transaction(async (inner) => {
            await this.handlers[event.type]?.(event, inner);
            await inner.getRepository(DomainEvent).update(event.id, { processedAt: new Date() });
          });
          done++;
        } catch (err) {
          // Left unprocessed; retried on the next tick, up to OUTBOX_MAX_ATTEMPTS.
          const message = (err as Error).message.slice(0, 500);
          await em
            .getRepository(DomainEvent)
            .update(event.id, { attempts: event.attempts + 1, lastError: message });
          this.logger.error(`outbox event=${event.id} type=${event.type} failed: ${message}`);
          if (event.attempts + 1 === OUTBOX_ALERT_ATTEMPTS) failures.push({ event, message });
        }
      }
      return done;
    });
    for (const { event, message } of failures) {
      await this.emails.alert(
        'outbox_failed',
        `domain_event ${event.id}`,
        `${event.type} failed ${OUTBOX_ALERT_ATTEMPTS} times: ${message}`,
      );
    }
    return processed;
  }

  /** C-E06 "casting is live" to the creator. */
  private async castingLive(event: DomainEvent, em: EntityManager) {
    const project = await em.getRepository(Project).findOneBy({ id: event.aggregateId });
    if (!project) return;
    const creator = await em.getRepository(Creator).findOne({
      where: { id: project.creatorId },
      select: { id: true, userId: true, slug: true },
    });
    const user = creator && (await em.getRepository(User).findOneBy({ id: creator.userId }));
    if (!creator || !user) return;
    await this.emails.send({
      template: 'C-E06',
      to: user.email,
      idempotencyKey: `project:${project.id}:C-E06:live`,
      data: {
        kind: 'live',
        project: project.title ?? 'Your project',
        castingUrl: this.emails.webUrl(
          creator.slug ? castingPagePath(creator.slug, project.shortId) : '/',
        ),
        projectUrl: this.emails.webUrl(`/studio/projects/${project.id}`),
      },
    });
  }

  /**
   * Casting finished (GR-23): C-E08 to the creator with what is outstanding,
   * and P04 to every paid cast member (a gift only once its recipient claimed
   * it), each with a fresh casting page link. Keys are per order, so a retry
   * after a partial run sends only what is missing.
   */
  private async castingFinished(event: DomainEvent, em: EntityManager) {
    const project = await em.getRepository(Project).findOneBy({ id: event.aggregateId });
    if (!project) return;
    const creator = await em.getRepository(Creator).findOne({
      where: { id: project.creatorId },
      select: { id: true, userId: true, displayName: true },
    });
    if (!creator) return;
    const title = project.title ?? 'Your project';

    const [stats] = await em.query(
      `WITH project_roles AS (SELECT "id", "total_spots", "deleted_at" FROM "roles" WHERE "project_id" = $1),
       paid AS (
         SELECT o."id" FROM "orders" o WHERE o."role_id" IN (SELECT "id" FROM project_roles)
            AND o."payment_status" = 'paid' AND o."needs_refund" = false
       )
       SELECT (SELECT count(*) FROM paid)::int AS "spotsSold",
              (SELECT coalesce(sum("total_spots"), 0) FROM project_roles WHERE "deleted_at" IS NULL)::int AS "totalSpots",
              (SELECT count(*) FROM "gifts" g JOIN paid ON paid."id" = g."order_id"
                WHERE g."claim_status" = 'unclaimed')::int AS "unclaimedGifts",
              (SELECT count(*) FROM "participants" pa JOIN paid ON paid."id" = pa."order_id"
                WHERE pa."materials_status" <> 'submitted')::int AS "incompleteMaterials"`,
      [project.id],
    );
    const user = await em.getRepository(User).findOneBy({ id: creator.userId });
    if (user) {
      await this.emails.send({
        template: 'C-E08',
        to: user.email,
        idempotencyKey: `project:${project.id}:C-E08:closed`,
        data: {
          project: title,
          ...stats,
          projectUrl: this.emails.webUrl(`/studio/projects/${project.id}`),
        },
      });
    }

    const cast: {
      orderId: string;
      participantId: string;
      email: string | null;
      buyerEmail: string;
      isGift: boolean;
      claimStatus: string | null;
    }[] = await em.query(
      `SELECT o."id" AS "orderId", pa."id" AS "participantId", pa."email", o."buyer_email" AS "buyerEmail",
              o."is_gift" AS "isGift", g."claim_status" AS "claimStatus"
         FROM "orders" o
         JOIN "roles" r ON r."id" = o."role_id"
         JOIN "participants" pa ON pa."order_id" = o."id"
         LEFT JOIN "gifts" g ON g."order_id" = o."id"
        WHERE r."project_id" = $1 AND o."payment_status" = 'paid' AND o."needs_refund" = false
        ORDER BY o."created_at"`,
      [project.id],
    );
    for (const member of cast) {
      if (member.isGift && member.claimStatus !== 'claimed') continue;
      // The gift buyer is not the cast member: a gift goes to the recipient's own address only.
      const to = member.email ?? (member.isGift ? null : member.buyerEmail);
      if (!to) continue;
      const key = `order:${member.orderId}:P04`;
      if (await em.getRepository(EmailEvent).existsBy({ idempotencyKey: key })) continue;
      await this.emails.send({
        template: 'P04',
        to,
        idempotencyKey: key,
        data: {
          project: title,
          creator: creator.displayName,
          castUrl: this.emails.webUrl(await this.castLinkForParticipant(em, member.participantId)),
          brand: { creatorName: creator.displayName },
        },
      });
    }
  }

  /** G01 to the gift buyer: the claim link to share, the private management link and the receipt. */
  private async giftReady(em: EntityManager, order: Order, key: string, receiptUrl: string) {
    const gift = await em
      .getRepository(Gift)
      .createQueryBuilder('g')
      .addSelect('g.recipientName')
      .where('g.orderId = :orderId', { orderId: order.id })
      .getOne();
    if (!gift || !gift.claimExpiresAt) return;
    const s = order.roleSnapshot;
    await this.emails.send({
      template: 'G01',
      to: order.buyerEmail,
      idempotencyKey: key,
      data: {
        role: s.name,
        project: s.projectTitle ?? 'the project',
        recipientName: gift.recipientName ?? 'your recipient',
        claimUrl: this.emails.webUrl(
          claimPath(giftToken(this.giftTokens, 'claim', gift.id, gift.tokenVersion)),
        ),
        manageUrl: this.emails.webUrl(
          managePath(giftToken(this.giftTokens, 'manage', gift.id, gift.tokenVersion)),
        ),
        claimBy: formatDay(gift.claimExpiresAt),
        orderRef: orderRef(order.id),
        amountCents: order.grossCents,
        currency: order.currency,
        receiptUrl,
        brand: { creatorName: s.creatorDisplayName },
      },
    });
  }

  /** F07 "Resend email" (GR-29): G01 again, one per request (the service limits how often). */
  private async giftLinksResent(event: DomainEvent, em: EntityManager) {
    const order = await this.order(em, event.aggregateId);
    if (!order?.isGift) return;
    const { token } = await this.tokens.issue(
      ActionTokenPurpose.OrderView,
      order.id,
      ORDER_VIEW_TTL_SECONDS,
    );
    await this.giftReady(
      em,
      order,
      `order:${order.id}:G01:resend:${event.id}`,
      this.emails.webUrl(`/order/${order.id}/status?t=${encodeURIComponent(token)}`),
    );
  }

  /**
   * G10 to the buyer after support reissued the gift links (GR-32). Skipped when a later reissue superseded this
   * one, since these links are already dead. The claim link goes out only while the gift can still be claimed.
   */
  private async giftLinksReissued(event: DomainEvent, em: EntityManager) {
    const order = await this.order(em, event.aggregateId);
    if (!order?.isGift) return;
    const { version } = event.payload as { version: number };
    const gift = await em.getRepository(Gift).findOneBy({ orderId: order.id });
    if (!gift || gift.tokenVersion !== version) return;
    const claimable =
      gift.claimStatus === GiftClaimStatus.Unclaimed &&
      !!gift.claimExpiresAt &&
      gift.claimExpiresAt.getTime() > Date.now();
    const s = order.roleSnapshot;
    await this.emails.send({
      template: 'G10',
      to: order.buyerEmail,
      idempotencyKey: `order:${order.id}:G10:${version}`,
      data: {
        project: s.projectTitle ?? 'the project',
        claimUrl: claimable
          ? this.emails.webUrl(claimPath(giftToken(this.giftTokens, 'claim', gift.id, version)))
          : null,
        manageUrl: this.emails.webUrl(
          managePath(giftToken(this.giftTokens, 'manage', gift.id, version)),
        ),
        claimBy: claimable && gift.claimExpiresAt ? formatDay(gift.claimExpiresAt) : null,
        brand: { creatorName: s.creatorDisplayName },
      },
    });
  }

  /** G02 to the buyer: the recipient verified their email and took the gift (GR-30). */
  private async giftClaimed(event: DomainEvent, em: EntityManager) {
    const order = await this.order(em, event.aggregateId);
    if (!order?.isGift) return;
    const gift = await em
      .getRepository(Gift)
      .createQueryBuilder('g')
      .addSelect('g.recipientName')
      .where('g.orderId = :orderId', { orderId: order.id })
      .getOne();
    if (!gift) return;
    const s = order.roleSnapshot;
    await this.emails.send({
      template: 'G02',
      to: order.buyerEmail,
      idempotencyKey: `order:${order.id}:G02`,
      data: {
        project: s.projectTitle ?? 'the project',
        recipientName: gift.recipientName ?? 'Your recipient',
        manageUrl: this.emails.webUrl(
          managePath(giftToken(this.giftTokens, 'manage', gift.id, gift.tokenVersion)),
        ),
        brand: { creatorName: s.creatorDisplayName },
      },
    });
  }

  /**
   * G07 to the recipient (no role name: the mystery holds) and C-E07 to the creator, whose materials view now
   * lists the recipient (GR-30).
   */
  private async giftMaterialsSubmitted(event: DomainEvent, em: EntityManager) {
    const order = await this.order(em, event.aggregateId);
    if (!order?.isGift) return;
    const { participantId } = event.payload as { participantId: string };
    const participant = await em
      .getRepository(Participant)
      .createQueryBuilder('p')
      .addSelect('p.email')
      .where('p.id = :id', { id: participantId })
      .getOne();
    const s = order.roleSnapshot;
    if (participant?.email) {
      await this.emails.send({
        template: 'G07',
        to: participant.email,
        idempotencyKey: `order:${order.id}:G07`,
        data: {
          project: s.projectTitle ?? 'the project',
          castUrl: this.emails.webUrl(await this.castLinkForParticipant(em, participantId)),
          brand: { creatorName: s.creatorDisplayName },
        },
      });
    }
    const to = await this.creatorEmail(em, s.projectId);
    if (!to) return;
    const slots: { slot: string }[] = await em.query(
      `SELECT DISTINCT "slot" FROM "materials"
        WHERE "participant_id" = $1 AND "verified_at" IS NOT NULL AND "deleted_at" IS NULL
          AND "access_state" = 'available'
        ORDER BY "slot"`,
      [participantId],
    );
    await this.emails.send({
      template: 'C-E07',
      to,
      idempotencyKey: `order:${order.id}:C-E07:gift-submitted`,
      data: {
        project: s.projectTitle ?? 'Your project',
        role: s.name,
        slots: slots.map((r) => r.slot),
        projectUrl: this.emails.webUrl(`/studio/projects/${s.projectId}`),
      },
    });
  }

  private order(em: EntityManager, id: string) {
    return em
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect('o.buyerEmail')
      .where('o.id = :id', { id })
      .getOne();
  }

  /** F01 to the fan (with a fresh order link) and C-E06 "spot sold" to the creator. */
  private async orderPaid(event: DomainEvent, em: EntityManager) {
    const order = await this.order(em, event.aggregateId);
    if (!order) return;
    const s = order.roleSnapshot;
    // Outside the event's transaction, like cast links: the emailed link must survive a rollback.
    const { token } = await this.tokens.issue(
      ActionTokenPurpose.OrderView,
      order.id,
      ORDER_VIEW_TTL_SECONDS,
    );
    const receiptUrl = this.emails.webUrl(
      `/order/${order.id}/status?t=${encodeURIComponent(token)}`,
    );
    if (order.isGift) {
      // A gift buyer is not in the cast: G01 with the claim and management links instead of F01.
      await this.giftReady(em, order, `order:${order.id}:G01`, receiptUrl);
    } else {
      await this.emails.send({
        template: 'F01',
        to: order.buyerEmail,
        idempotencyKey: `order:${order.id}:F01`,
        data: {
          role: s.name,
          project: s.projectTitle ?? 'the project',
          orderRef: orderRef(order.id),
          passUrl: receiptUrl,
          castUrl: this.emails.webUrl(await this.castLinkFor(em, order)),
        },
      });
    }

    const creatorEmail = await this.creatorEmail(em, s.projectId);
    if (creatorEmail) {
      await this.emails.send({
        template: 'C-E06',
        to: creatorEmail,
        idempotencyKey: `order:${order.id}:C-E06:sold`,
        data: {
          kind: 'sold',
          project: s.projectTitle ?? 'Your project',
          role: s.name,
          amountCents: order.grossCents,
          currency: order.currency,
          projectUrl: this.emails.webUrl(`/studio/projects/${s.projectId}`),
        },
      });
    }
  }

  /** F02 while a delayed payment method clears. */
  private async paymentProcessing(event: DomainEvent, em: EntityManager) {
    const order = await this.order(em, event.aggregateId);
    if (!order) return;
    await this.emails.send({
      template: 'F02',
      to: order.buyerEmail,
      idempotencyKey: `order:${order.id}:F02`,
      data: { project: order.roleSnapshot.projectTitle ?? 'the project' },
    });
  }

  /** F03 when the Stripe session expired or the payment failed. */
  private async paymentNotCompleted(event: DomainEvent, em: EntityManager) {
    const order = await this.order(em, event.aggregateId);
    if (!order) return;
    const s = order.roleSnapshot;
    await this.emails.send({
      template: 'F03',
      to: order.buyerEmail,
      idempotencyKey: `order:${order.id}:F03`,
      data: {
        role: s.name,
        project: s.projectTitle ?? 'the project',
        castingUrl: this.emails.webUrl(await castingPath(em, s.projectId, s.roleId)),
      },
    });
  }

  /** X07 once a refund has been created on Stripe; the amount is the refund's, not the order's. */
  private async refundInitiated(event: DomainEvent, em: EntityManager) {
    const order = await this.order(em, event.aggregateId);
    if (!order) return;
    const p = event.payload as { amountCents?: number; currency?: string };
    await this.emails.send({
      template: 'X07',
      to: order.buyerEmail,
      idempotencyKey: `order:${order.id}:X07`,
      data: {
        amountCents: p.amountCents ?? order.grossCents - order.refundedCents,
        currency: p.currency ?? order.currency,
        orderRef: orderRef(order.id),
        castUrl: await this.buyerCastUrl(em, order),
      },
    });
  }

  /** X08 once Stripe confirmed the refund (charge.refunded). */
  private async refundConfirmed(event: DomainEvent, em: EntityManager) {
    const order = await this.order(em, event.aggregateId);
    if (!order) return;
    const p = event.payload as { amountCents: number; currency: string };
    await this.emails.send({
      template: 'X08',
      to: order.buyerEmail,
      idempotencyKey: `order:${order.id}:X08`,
      data: {
        amountCents: p.amountCents,
        currency: p.currency,
        orderRef: orderRef(order.id),
        castUrl: await this.buyerCastUrl(em, order),
      },
    });
  }

  /** X09 to the buyer and an admin alert: Stripe refused the refund or it ran out of retries (GR-24). */
  private async refundFailed(event: DomainEvent, em: EntityManager) {
    const order = await this.order(em, event.aggregateId);
    if (!order) return;
    const refundId = (event.payload as { refundId?: string }).refundId ?? 'unknown';
    await this.emails.alert(
      'refund_failed',
      `order ${order.id}`,
      `refund ${refundId} failed; return the money by hand or retry from the admin tools`,
    );
    await this.emails.send({
      template: 'X09',
      to: order.buyerEmail,
      idempotencyKey: `order:${order.id}:X09`,
      data: {
        orderRef: orderRef(order.id),
        supportEmail: this.emailConfig.supportEmail,
        castUrl: await this.buyerCastUrl(em, order),
      },
    });
  }

  /**
   * P07 (GR-27): a live project's release estimate moved. To everyone in the cast, like P09; the key carries
   * the new estimate, so moving it again sends again but a retry never does. Never names the role.
   */
  private async estimateChanged(event: DomainEvent, em: EntityManager) {
    const project = await em.getRepository(Project).findOneBy({ id: event.aggregateId });
    const p = event.payload as {
      changeId?: string;
      from: string | null;
      to: string;
      reason?: string | null;
    };
    if (!project || !p.to) return;
    // C-E14 (Nai, 11 Dec): every change is confirmed to the creator, even one a later change supersedes.
    const creatorTo = await this.creatorEmail(em, project.id);
    if (creatorTo && p.reason) {
      await this.sendOnce(
        em,
        p.changeId ? `estimate:${p.changeId}:C-E14` : `project:${project.id}:C-E14:${p.to}`,
        {
          template: 'C-E14',
          to: creatorTo,
          data: {
            project: project.title ?? 'Your project',
            oldEstimate: p.from ? formatMonth(p.from) : null,
            newEstimate: formatMonth(p.to),
            note: p.reason,
            projectUrl: this.emails.webUrl(`/studio/projects/${project.id}`),
          },
        },
      );
    }
    // Superseded by a later change: only the latest estimate is worth an email to the cast.
    if (monthOf(project.releaseEstimateCurrent) !== p.to) return;
    if (p.changeId) {
      const [latest] = await em.query<{ id: string }[]>(
        `SELECT id FROM release_estimate_changes WHERE project_id = $1
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [project.id],
      );
      if (latest?.id !== p.changeId) return;
    }
    const creator = await em.getRepository(Creator).findOne({
      where: { id: project.creatorId },
      select: { id: true, displayName: true },
    });
    if (!creator) return;
    for (const m of await this.castRecipients(em, project.id)) {
      if (!m.email) continue;
      // Keyed by the change (GR-36): moving back to an earlier month tells the cast again; a retry never does.
      const key = p.changeId
        ? `estimate:${p.changeId}:P07:${m.participantId}`
        : `project:${project.id}:P07:${p.to}:${m.participantId}`;
      await this.sendOnce(em, key, {
        template: 'P07',
        to: m.email,
        mysteryCheck: { participantId: m.participantId, creatorText: [p.reason] },
        data: {
          project: project.title ?? 'The project',
          oldEstimate: p.from ? formatMonth(p.from) : null,
          newEstimate: formatMonth(p.to),
          reason: p.reason ?? null,
          castUrl: this.emails.webUrl(await this.castLinkForParticipant(em, m.participantId)),
          brand: { creatorName: creator.displayName },
        },
      });
    }
  }

  /** Everyone in the cast (paid, not owed a refund, consented, gifts once claimed) with their address. */
  private castRecipients(
    em: EntityManager,
    projectId: string,
  ): Promise<
    {
      participantId: string;
      orderId: string;
      isGift: boolean;
      email: string | null;
      buyerEmail: string;
    }[]
  > {
    return em.query(
      `SELECT p."id" AS "participantId", o."id" AS "orderId", o."is_gift" AS "isGift",
              COALESCE(p."email", g."recipient_email") AS "email", o."buyer_email" AS "buyerEmail"
         FROM "participants" p
         JOIN "orders" o ON o."id" = p."order_id"
         JOIN "roles" r ON r."id" = o."role_id"
         LEFT JOIN "gifts" g ON g."order_id" = o."id"
        WHERE r."project_id" = $1 AND o."payment_status" = 'paid' AND o."needs_refund" = false
          AND p."consent_id" IS NOT NULL
          AND (o."is_gift" = false OR g."claim_status" = 'claimed')
        ORDER BY o."created_at", o."id"`,
      [projectId],
    );
  }

  /**
   * Project cancelled (GR-24): C-E12 to the creator; X05 to each personal cast
   * member; for a gift, X06 to the buyer and X05 (no refund details) to a
   * recipient who claimed it. The cast is every order refunded because of the
   * cancel, plus disputed ones. Keys are per order, so a retry sends only what
   * is missing.
   */
  private async projectCancelled(event: DomainEvent, em: EntityManager) {
    const project = await em.getRepository(Project).findOneBy({ id: event.aggregateId });
    if (!project) return;
    const creator = await em.getRepository(Creator).findOne({
      where: { id: project.creatorId },
      select: { id: true, userId: true, displayName: true },
    });
    if (!creator) return;
    const title = project.title ?? 'Your project';

    const cast: {
      orderId: string;
      buyerEmail: string;
      isGift: boolean;
      participantId: string | null;
      email: string | null;
      recipientEmail: string | null;
      claimStatus: string | null;
      amountCents: number | null;
      currency: string | null;
    }[] = await em.query(
      `SELECT o."id" AS "orderId", o."buyer_email" AS "buyerEmail", o."is_gift" AS "isGift",
              pa."id" AS "participantId", pa."email", g."recipient_email" AS "recipientEmail", g."claim_status" AS "claimStatus",
              rf."amount_cents" AS "amountCents", rf."currency"
         FROM "orders" o
         JOIN "roles" r ON r."id" = o."role_id"
         LEFT JOIN "refunds" rf ON rf."order_id" = o."id" AND rf."reason" = 'project_cancelled'
         LEFT JOIN "participants" pa ON pa."order_id" = o."id"
         LEFT JOIN "gifts" g ON g."order_id" = o."id"
        WHERE r."project_id" = $1 AND o."needs_refund" = false
          AND (rf."id" IS NOT NULL OR o."payment_status" = 'disputed')
        ORDER BY o."created_at", o."id"`,
      [project.id],
    );

    const totals = new Map<string, number>();
    for (const m of cast) {
      if (m.amountCents && m.currency)
        totals.set(m.currency, (totals.get(m.currency) ?? 0) + m.amountCents);
    }
    const creatorUser = await em.getRepository(User).findOneBy({ id: creator.userId });
    if (creatorUser) {
      await this.emails.send({
        template: 'C-E12',
        to: creatorUser.email,
        idempotencyKey: `project:${project.id}:C-E12:cancelled`,
        data: {
          project: title,
          refunds: cast.filter((m) => m.amountCents).length,
          refundTotals: [...totals].map(([currency, amountCents]) => ({ currency, amountCents })),
          earningsUrl: this.emails.webUrl('/studio/earnings'),
        },
      });
    }

    const castUrlOf = async (participantId: string | null) =>
      participantId
        ? this.emails.webUrl(await this.castLinkForParticipant(em, participantId))
        : null;
    for (const m of cast) {
      const refund =
        m.amountCents && m.currency
          ? { amountCents: m.amountCents, currency: m.currency }
          : undefined;
      if (!m.isGift) {
        await this.sendOnce(em, `order:${m.orderId}:X05`, {
          template: 'X05',
          to: m.email ?? m.buyerEmail,
          data: {
            project: title,
            creator: creator.displayName,
            ...(refund ? { refund } : {}),
            castUrl: await castUrlOf(m.participantId),
          },
        });
        continue;
      }
      const recipient = m.claimStatus === 'claimed' ? (m.email ?? m.recipientEmail) : null;
      if (refund) {
        await this.sendOnce(em, `order:${m.orderId}:X06`, {
          template: 'X06',
          to: m.buyerEmail,
          data: { project: title, refund, recipientNotified: !!recipient },
        });
      }
      if (recipient) {
        // The recipient never sees what the gift cost (GR-31 secrecy).
        await this.sendOnce(em, `order:${m.orderId}:X05`, {
          template: 'X05',
          to: recipient,
          data: {
            project: title,
            creator: creator.displayName,
            giftRecipient: true,
            castUrl: await castUrlOf(m.participantId),
          },
        });
      }
    }
  }

  /**
   * Release (GR-25): P09 to every cast member still in the cast (paid, not refunding, gifts once claimed), P10
   * to the buyer of each claimed gift (nothing about the recipient), C-E10 to the creator. One email per key, so
   * a retried event never sends twice.
   */
  private async projectReleased(event: DomainEvent, em: EntityManager) {
    const project = await em.getRepository(Project).findOneBy({ id: event.aggregateId });
    if (!project || project.status !== 'released' || !project.releaseUrl) return;
    const creator = await em.getRepository(Creator).findOne({
      where: { id: project.creatorId },
      select: { id: true, userId: true, displayName: true, slug: true },
    });
    if (!creator) return;
    const title = project.title ?? 'The project';

    const cast = await this.castRecipients(em, project.id);
    const projectUrl = creator.slug
      ? this.emails.webUrl(castingPagePath(creator.slug, project.shortId))
      : null;
    let notified = 0;
    for (const m of cast) {
      if (m.email) {
        notified++;
        await this.sendOnce(em, `release:${project.id}:P09:${m.participantId}`, {
          template: 'P09',
          to: m.email,
          data: {
            project: title,
            creator: creator.displayName,
            message: project.releaseMessage,
            releaseUrl: project.releaseUrl,
            castUrl: this.emails.webUrl(await this.castLinkForParticipant(em, m.participantId)),
            brand: { creatorName: creator.displayName },
          },
        });
      }
      if (m.isGift) {
        await this.sendOnce(em, `release:${project.id}:P10:${m.orderId}`, {
          template: 'P10',
          to: m.buyerEmail,
          data: { project: title, projectUrl, brand: { creatorName: creator.displayName } },
        });
      }
    }

    const creatorUser = await em.getRepository(User).findOneBy({ id: creator.userId });
    if (creatorUser) {
      await this.sendOnce(em, `release:${project.id}:C-E10`, {
        template: 'C-E10',
        to: creatorUser.email,
        data: {
          project: title,
          castNotified: notified,
          reviewWindowDays: REVIEW_WINDOW_DAYS,
          projectUrl: this.emails.webUrl(`/studio/projects/${project.id}`),
        },
      });
    }
  }

  /** One email per key, even across retries of a partly processed event. */
  private async sendOnce<K extends EmailTemplateId>(
    em: EntityManager,
    idempotencyKey: string,
    email: Omit<SendEmailInput<K>, 'idempotencyKey'>,
  ) {
    if (await em.getRepository(EmailEvent).existsBy({ idempotencyKey })) return;
    await this.emails.send({ ...email, idempotencyKey });
  }

  /**
   * A fresh casting page link (GR-53) for the fan of an order. Every order email
   * carries one; the raw token goes only into the email.
   */
  private async castLinkFor(em: EntityManager, order: Order): Promise<string> {
    const participant =
      (await em.getRepository(Participant).findOneBy({ orderId: order.id })) ??
      (order.participantId
        ? await em.getRepository(Participant).findOneBy({ id: order.participantId })
        : null);
    if (!participant) return '/';
    return this.castLinkForParticipant(em, participant.id);
  }

  /**
   * Issued outside the event's transaction: the email goes out at once, so its link must stay valid even if
   * the rest of the handler fails and rolls back.
   */
  private async castLinkForParticipant(_em: EntityManager, participantId: string) {
    const { token } = await this.tokens.issue(
      ActionTokenPurpose.ParticipantAccess,
      participantId,
      CAST_LINK_TTL_SECONDS,
    );
    return castPath(token);
  }

  /**
   * The cast link for a refund email to the order's buyer, only when the buyer is the cast member: never for a
   * gift (the buyer must not see the recipient's page) or a late payment (never in the cast).
   */
  private async buyerCastUrl(em: EntityManager, order: Order): Promise<string | null> {
    if (order.isGift || order.needsRefund) return null;
    const participant = await em.getRepository(Participant).findOneBy({ orderId: order.id });
    return participant
      ? this.emails.webUrl(await this.castLinkForParticipant(em, participant.id))
      : null;
  }

  /**
   * C-E07 to the creator when a cast member adds or replaces photos. One email
   * per cast member per window: later changes in the same window are covered by
   * the "new" flag in Studio, not another email.
   */
  private async materialsUpdated(event: DomainEvent, em: EntityManager) {
    const { projectId, roleId } = event.payload as { projectId: string; roleId: string };
    const to = await this.creatorEmail(em, projectId);
    if (!to) return;
    const windowStart = new Date(
      Math.floor(event.createdAt.getTime() / (MATERIALS_NOTICE_WINDOW_SECONDS * 1000)) *
        MATERIALS_NOTICE_WINDOW_SECONDS *
        1000,
    );
    const slots: { slot: string }[] = await em.query(
      `SELECT DISTINCT "slot" FROM "materials"
        WHERE "participant_id" = $1 AND "verified_at" >= $2 AND "deleted_at" IS NULL
          AND "access_state" <> 'pending_scan'
        ORDER BY "slot"`,
      [event.aggregateId, windowStart],
    );
    const project = await em.getRepository(Project).findOneBy({ id: projectId });
    const role = await em.getRepository(Role).findOne({ where: { id: roleId }, withDeleted: true });
    await this.emails.send({
      template: 'C-E07',
      to,
      idempotencyKey: `participant:${event.aggregateId}:C-E07:${windowStart.toISOString()}`,
      data: {
        project: project?.title ?? 'Your project',
        role: role?.name ?? 'a role',
        slots: slots.length ? slots.map((s) => s.slot) : [String(event.payload.slot ?? 'photo')],
        projectUrl: this.emails.webUrl(`/studio/projects/${projectId}`),
      },
    });
  }

  /** The request, its cast member (with email) and the project, for P01 to P03. */
  private async replacementContext(event: DomainEvent, em: EntityManager) {
    const requestId = (event.payload as { requestId: string }).requestId;
    const request = await em.getRepository(ReplacementRequest).findOneBy({ id: requestId });
    const participant = await em
      .getRepository(Participant)
      .createQueryBuilder('p')
      .addSelect('p.email')
      .where('p.id = :id', { id: event.aggregateId })
      .getOne();
    if (!request || !participant?.email) return null;
    const role = await em
      .getRepository(Role)
      .findOne({ where: { id: participant.roleId }, withDeleted: true });
    const project = role && (await em.getRepository(Project).findOneBy({ id: role.projectId }));
    const creator =
      project &&
      (await em.getRepository(Creator).findOne({
        where: { id: project.creatorId },
        select: { id: true, displayName: true, userId: true },
      }));
    if (!role || !project || !creator) return null;
    const castUrl = async () =>
      this.emails.webUrl(
        `${await this.castLinkForParticipant(em, participant.id)}?request=${encodeURIComponent(request.id)}`,
      );
    return { request, participant, role, project, creator, castUrl, email: participant.email };
  }

  /** P01: the creator asked for replacements (GR-21). No role name: a gift may be a mystery (GR-31). */
  private async replacementRequested(event: DomainEvent, em: EntityManager) {
    const ctx = await this.replacementContext(event, em);
    if (!ctx) return;
    const labels = new Map(slotsForRole(ctx.role).map((s) => [s.slot, s.label]));
    await this.emails.send({
      template: 'P01',
      to: ctx.email,
      idempotencyKey: `replacement:${ctx.request.id}:P01`,
      mysteryCheck: {
        participantId: ctx.participant.id,
        creatorText: [ctx.request.reason, ...ctx.request.slots.map((x) => labels.get(x) ?? x)],
      },
      data: {
        creator: ctx.creator.displayName,
        project: ctx.project.title ?? 'the project',
        items: ctx.request.slots.map((s) => labels.get(s) ?? s),
        reason: ctx.request.reason ?? '',
        castUrl: await ctx.castUrl(),
        dueOn: formatDay(ctx.request.expiresAt),
        brand: { creatorName: ctx.creator.displayName },
      },
    });
  }

  /** P02: still open after 3 days. */
  private async replacementReminder(event: DomainEvent, em: EntityManager) {
    const ctx = await this.replacementContext(event, em);
    if (!ctx || ctx.request.status !== 'open') return;
    await this.emails.send({
      template: 'P02',
      to: ctx.email,
      idempotencyKey: `replacement:${ctx.request.id}:P02`,
      data: {
        project: ctx.project.title ?? 'the project',
        castUrl: await ctx.castUrl(),
        dueOn: formatDay(ctx.request.expiresAt),
        brand: { creatorName: ctx.creator.displayName },
      },
    });
  }

  /** P03 to the fan and C-E07 to the creator, once per request. */
  private async replacementFulfilled(event: DomainEvent, em: EntityManager) {
    const ctx = await this.replacementContext(event, em);
    if (!ctx) return;
    await this.emails.send({
      template: 'P03',
      to: ctx.email,
      idempotencyKey: `replacement:${ctx.request.id}:P03`,
      data: {
        project: ctx.project.title ?? 'the project',
        castUrl: this.emails.webUrl(await this.castLinkForParticipant(em, ctx.participant.id)),
      },
    });
    const creatorUser = await em.getRepository(User).findOneBy({ id: ctx.creator.userId });
    if (!creatorUser) return;
    await this.emails.send({
      template: 'C-E07',
      to: creatorUser.email,
      idempotencyKey: `replacement:${ctx.request.id}:C-E07`,
      data: {
        project: ctx.project.title ?? 'Your project',
        role: ctx.role.name,
        slots: ctx.request.slots,
        projectUrl: this.emails.webUrl(`/studio/projects/${ctx.project.id}`),
      },
    });
  }

  /**
   * F08: the malware scan rejected an upload (GR-39). Only to a cast member (paid order): a fan still on the
   * casting page before checkout sees the slot marked `rejected` there instead. No role name (mystery gifts); the
   * slot label, which a creator may have written, is checked against the role at send time.
   */
  private async materialRejected(event: DomainEvent, em: EntityManager) {
    const { materialId, slot } = event.payload as { materialId: string; slot: string };
    const participant = await em
      .getRepository(Participant)
      .createQueryBuilder('p')
      .addSelect('p.email')
      .where('p.id = :id', { id: event.aggregateId })
      .getOne();
    if (!participant?.email || !participant.orderId) return;
    const order = await em.getRepository(Order).findOneBy({ id: participant.orderId });
    if (!order || order.paymentStatus !== PaymentStatus.Paid) return;
    const role = await em
      .getRepository(Role)
      .findOne({ where: { id: participant.roleId }, withDeleted: true });
    if (!role) return;
    const item = slotsForRole(role).find((s) => s.slot === slot)?.label ?? 'one of your files';
    await this.emails.send({
      template: 'F08',
      to: participant.email,
      idempotencyKey: `material:${materialId}:F08`,
      mysteryCheck: { participantId: participant.id, creatorText: [item] },
      data: {
        project: order.roleSnapshot.projectTitle ?? 'the project',
        item,
        castUrl: this.emails.webUrl(await this.castLinkForParticipant(em, participant.id)),
        brand: { creatorName: order.roleSnapshot.creatorDisplayName },
      },
    });
  }

  /** F04: a fresh secure casting link the fan asked for. A mystery gift recipient never sees the role. */
  private async castLinkRequested(event: DomainEvent, em: EntityManager) {
    const participant = await em
      .getRepository(Participant)
      .createQueryBuilder('p')
      .addSelect('p.email')
      .where('p.id = :id', { id: event.aggregateId })
      .getOne();
    if (!participant?.email || !participant.orderId) return;
    const order = await em.getRepository(Order).findOneBy({ id: participant.orderId });
    if (!order) return;
    const s = order.roleSnapshot;
    await this.emails.send({
      template: 'F04',
      to: participant.email,
      idempotencyKey: `participant:${participant.id}:F04:${event.id}`,
      data: {
        role: order.isGift ? null : s.name,
        project: s.projectTitle ?? 'the project',
        castUrl: this.emails.webUrl(await this.castLinkForParticipant(em, participant.id)),
      },
    });
  }

  private async creatorEmail(em: EntityManager, projectId: string): Promise<string | null> {
    const project = await em.getRepository(Project).findOneBy({ id: projectId });
    const creator =
      project &&
      (await em.getRepository(Creator).findOne({
        where: { id: project.creatorId },
        select: { id: true, userId: true },
      }));
    const user = creator && (await em.getRepository(User).findOneBy({ id: creator.userId }));
    return user?.email ?? null;
  }
}

/** "16 December 2026" (UTC): the fan's time zone is not known. */
function formatDay(date: Date | null): string {
  if (!date) return 'soon';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/** "February 2027" from `YYYY-MM`. */
function formatMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** `YYYY-MM` of a stored `YYYY-MM-01` date (string or Date). */
function monthOf(value: string | Date | null): string | null {
  if (!value) return null;
  return (typeof value === 'string' ? value : value.toISOString()).slice(0, 7);
}
