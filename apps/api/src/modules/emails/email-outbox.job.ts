import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ActionTokenPurpose,
  CAST_LINK_TTL_SECONDS,
  MATERIALS_NOTICE_WINDOW_SECONDS,
  ORDER_VIEW_TTL_SECONDS,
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
import { EmailEvent } from './entities/email-event.entity';
import { Role } from '../roles/entities/role.entity';
import { castingPath, orderRef } from '../payments/order-status.service';
import { Project } from '../projects/entities/project.entity';
import { User } from '../users/entities/user.entity';
import { EmailService } from './email.service';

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
    [OrderEvent.RefundInitiated]: (event, em) => this.refundInitiated(event, em),
    [ParticipantEvent.MaterialsUpdated]: (event, em) => this.materialsUpdated(event, em),
    [ParticipantEvent.CastLinkRequested]: (event, em) => this.castLinkRequested(event, em),
    [OrderEvent.LatePayment]: async (event) => {
      // Admin alert until the admin console exists (GR-36): the log line is the alert.
      this.logger.error(`ALERT late payment needs refund: order=${event.aggregateId}`);
    },
  };

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly emails: EmailService,
    private readonly tokens: ActionTokensService,
  ) {}

  @Cron(CronExpression.EVERY_10_SECONDS, { name: 'email-outbox' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.run();
  }

  async run(batch = 50): Promise<number> {
    return this.dataSource.transaction(async (em) => {
      const events = await em
        .getRepository(DomainEvent)
        .createQueryBuilder('event')
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .where({ processedAt: IsNull() })
        .orderBy('event.createdAt', 'ASC')
        .limit(batch)
        .getMany();
      let processed = 0;
      for (const event of events) {
        try {
          await this.handlers[event.type]?.(event, em);
          await em.getRepository(DomainEvent).update(event.id, { processedAt: new Date() });
          processed++;
        } catch (err) {
          // Left unprocessed; retried on the next tick.
          this.logger.error(
            `ALERT outbox event=${event.id} type=${event.type} failed`,
            err as Error,
          );
        }
      }
      return processed;
    });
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
    const { token } = await this.tokens.issue(
      ActionTokenPurpose.OrderView,
      order.id,
      ORDER_VIEW_TTL_SECONDS,
      em,
    );
    await this.emails.send({
      template: 'F01',
      to: order.buyerEmail,
      idempotencyKey: `order:${order.id}:F01`,
      data: {
        role: s.name,
        project: s.projectTitle ?? 'the project',
        orderRef: orderRef(order.id),
        passUrl: this.emails.webUrl(`/order/${order.id}/status?t=${encodeURIComponent(token)}`),
        castUrl: this.emails.webUrl(await this.castLinkFor(em, order)),
      },
    });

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

  /** X07 once a refund has been created on Stripe. */
  private async refundInitiated(event: DomainEvent, em: EntityManager) {
    const order = await this.order(em, event.aggregateId);
    if (!order) return;
    await this.emails.send({
      template: 'X07',
      to: order.buyerEmail,
      idempotencyKey: `order:${order.id}:X07`,
      data: {
        amountCents: order.grossCents,
        currency: order.currency,
        orderRef: orderRef(order.id),
      },
    });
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

  private async castLinkForParticipant(em: EntityManager, participantId: string) {
    const { token } = await this.tokens.issue(
      ActionTokenPurpose.ParticipantAccess,
      participantId,
      CAST_LINK_TTL_SECONDS,
      em,
    );
    return castPath(token);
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

  /** F-LINK: a fresh casting page link the fan asked for. */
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
      template: 'F-LINK',
      to: participant.email,
      idempotencyKey: `participant:${participant.id}:F-LINK:${event.id}`,
      data: {
        role: s.name,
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
