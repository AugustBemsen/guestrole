import { createHash } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ActionTokenPurpose,
  GiftClaimStatus,
  MaterialAccessState,
  PaymentStatus,
  PayoutStatus,
  ProjectStatus,
  RefundReason,
  UserRole,
} from '@guestrole/shared';
import { DataSource, type EntityManager } from 'typeorm';
import { ActionTokensService } from '../auth/action-tokens.service';
import { Creator } from '../creators/creator.entity';
import { CreatorPayoutJob } from '../earnings/creator-payout.job';
import { PayoutsService } from '../earnings/payouts.service';
import { EmailService } from '../emails/email.service';
import { OrderEvent, ParticipantEvent, recordEvent } from '../events/domain-events';
import { Gift } from '../gifts/entities/gift.entity';
import { giftTokenHash, GIFT_TOKENS_CONFIG, type GiftTokensConfig } from '../gifts/gift-tokens';
import { Material } from '../materials/entities/material.entity';
import { CheckoutService } from '../checkout/checkout.service';
import { MediaService } from '../materials/media.service';
import { Order } from '../orders/entities/order.entity';
import { Participant } from '../orders/entities/participant.entity';
import { CastLinkService } from '../participant-access/cast-link.service';
import { Refund } from '../payments/entities/refund.entity';
import { orderRef } from '../payments/order-status.service';
import { requestRefund } from '../payments/refunds';
import { RefundsService } from '../payments/refunds.service';
import { ProjectCancelService } from '../projects/project-cancel.service';
import { Project } from '../projects/entities/project.entity';
import { STRIPE_CONFIG, type StripeConfig } from '../stripe/stripe.config';
import { User } from '../users/entities/user.entity';
import { AdminAuditService } from './admin-audit.service';
import type { AdminUser } from './admin-auth';
import { AdminAuditLog } from './entities/admin-audit-log.entity';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUDIT_PAGE = 50;

export interface AdminSearchResult {
  creators: {
    id: string;
    displayName: string;
    slug: string | null;
    email: string;
    restricted: boolean;
  }[];
  projects: {
    id: string;
    title: string | null;
    shortId: string;
    status: string;
    creatorId: string;
  }[];
  orders: {
    id: string;
    ref: string;
    paymentStatus: string;
    isGift: boolean;
    project: string | null;
    role: string;
    grossCents: number;
    currency: string;
    createdAt: Date;
  }[];
}

/**
 * The admin console's API (GR-32): exact-match search, detail views (each logged as a view of personal data),
 * and support actions. Every action takes a reason and writes one `admin_audit_log` row in the same transaction
 * as the change, so an action never happens unrecorded.
 */
@Injectable()
export class AdminService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly audit: AdminAuditService,
    private readonly castLinks: CastLinkService,
    private readonly tokens: ActionTokensService,
    private readonly refunds: RefundsService,
    private readonly cancels: ProjectCancelService,
    private readonly payouts: PayoutsService,
    private readonly payoutJob: CreatorPayoutJob,
    private readonly emails: EmailService,
    private readonly media: MediaService,
    private readonly checkout: CheckoutService,
    @Inject(GIFT_TOKENS_CONFIG) private readonly giftTokens: GiftTokensConfig,
    @Inject(STRIPE_CONFIG) private readonly stripe: StripeConfig,
  ) {}

  // ---- Search and views ----------------------------------------------------------------------

  /**
   * Exact match only: creator slug or login email, project title (any case) or short ID, order ID, Stripe payment
   * intent ID, or a participant's, buyer's or gift recipient's email.
   */
  async search(admin: AdminUser, raw: string): Promise<AdminSearchResult> {
    const q = raw.trim();
    const lower = q.toLowerCase();
    const result: AdminSearchResult = { creators: [], projects: [], orders: [] };
    if (!q) return result;
    result.creators = await this.db.query(
      `SELECT c."id", c."display_name" AS "displayName", c."slug", u."email",
              (c."restricted_at" IS NOT NULL) AS "restricted"
         FROM "creators" c JOIN "users" u ON u."id" = c."user_id"
        WHERE c."slug" = $1 OR lower(u."email") = $1 OR ($2::boolean AND c."id" = $3::uuid)
        LIMIT 20`,
      [lower, UUID.test(q), UUID.test(q) ? q : null],
    );
    result.projects = await this.db.query(
      `SELECT p."id", p."title", p."short_id" AS "shortId", p."status", p."creator_id" AS "creatorId"
         FROM "projects" p
        WHERE p."deleted_at" IS NULL
          AND (lower(p."title") = $1 OR p."short_id" = $2 OR ($3::boolean AND p."id" = $4::uuid))
        ORDER BY p."created_at" DESC LIMIT 20`,
      [lower, q, UUID.test(q), UUID.test(q) ? q : null],
    );
    result.orders = await this.db.query(
      `SELECT DISTINCT o."id", o."payment_status" AS "paymentStatus", o."is_gift" AS "isGift",
              o."role_snapshot"->>'projectTitle' AS "project", o."role_snapshot"->>'name' AS "role",
              o."gross_cents" AS "grossCents", o."currency", o."created_at" AS "createdAt"
         FROM "orders" o
         LEFT JOIN "participants" pa ON pa."order_id" = o."id"
         LEFT JOIN "gifts" g ON g."order_id" = o."id"
        WHERE ($1::boolean AND o."id" = $2::uuid)
           OR o."stripe_payment_intent_id" = $3
           OR ($4::boolean AND (lower(o."buyer_email") = $5 OR lower(pa."email") = $5
                                OR lower(g."recipient_email") = $5))
        ORDER BY o."created_at" DESC LIMIT 50`,
      [UUID.test(q), UUID.test(q) ? q : null, q, q.includes('@'), lower],
    );
    for (const o of result.orders) Object.assign(o, { ref: orderRef(o.id) });
    await this.audit.record({
      adminUserId: admin.id,
      action: 'view.search',
      targetType: 'search',
      targetId: admin.id,
      // The query may be an email: keep only a hash, enough to match a later report.
      details: {
        queryHash: createHash('sha256').update(lower).digest('hex').slice(0, 16),
        hits: result.creators.length + result.projects.length + result.orders.length,
      },
    });
    return result;
  }

  async creator(admin: AdminUser, creatorId: string) {
    const creator = await this.db
      .getRepository(Creator)
      .createQueryBuilder('c')
      .addSelect(['c.userId', 'c.stripeAccountId', 'c.payoutsPausedAt'])
      .where('c.id = :creatorId', { creatorId })
      .getOne();
    if (!creator) throw new NotFoundException('Creator not found');
    const user = await this.db.getRepository(User).findOneByOrFail({ id: creator.userId });
    const projects: unknown[] = await this.db.query(
      `SELECT p."id", p."title", p."short_id" AS "shortId", p."status", p."created_at" AS "createdAt"
         FROM "projects" p WHERE p."creator_id" = $1 AND p."deleted_at" IS NULL
        ORDER BY p."created_at" DESC`,
      [creatorId],
    );
    const payouts: unknown[] = await this.db.query(
      `SELECT "id", "amount_cents" AS "amountCents", "currency", "status", "stripe_transfer_id" AS "stripeTransferId",
              "order_ids" AS "orderIds", "created_at" AS "createdAt", "created_by" IS NULL AS "automatic",
              "attempts", "last_error" AS "lastError"
         FROM "payouts" WHERE "creator_id" = $1 ORDER BY "created_at" DESC`,
      [creatorId],
    );
    await this.audit.record({
      adminUserId: admin.id,
      action: 'view.creator',
      targetType: 'creator',
      targetId: creatorId,
    });
    return {
      id: creator.id,
      displayName: creator.displayName,
      slug: creator.slug,
      email: user.email,
      emailVerified: !!user.emailVerifiedAt,
      createdAt: creator.createdAt,
      restrictedAt: creator.restrictedAt,
      payoutsPausedAt: creator.payoutsPausedAt,
      deletionRequestedAt: user.deletionRequestedAt,
      stripe: {
        accountId: creator.stripeAccountId,
        ready: creator.stripeReady,
        dashboardUrl: creator.stripeAccountId
          ? `${this.dashboard()}/connect/accounts/${creator.stripeAccountId}`
          : null,
      },
      projects,
      payouts,
    };
  }

  async project(admin: AdminUser, projectId: string) {
    const project = await this.db.getRepository(Project).findOne({
      where: { id: projectId },
      withDeleted: true,
    });
    if (!project) throw new NotFoundException('Project not found');
    const roles: unknown[] = await this.db.query(
      `SELECT r."id", r."name", r."price_cents" AS "priceCents", r."currency", r."total_spots" AS "totalSpots",
              (r."deleted_at" IS NOT NULL) AS "deleted",
              count(s.*) FILTER (WHERE s."state" = 'sold')::int AS "sold",
              count(s.*) FILTER (WHERE s."state" = 'reserved')::int AS "reserved"
         FROM "roles" r LEFT JOIN "spots" s ON s."role_id" = r."id"
        WHERE r."project_id" = $1 GROUP BY r."id" ORDER BY r."created_at"`,
      [projectId],
    );
    const orders: { id: string }[] = await this.db.query(
      `SELECT o."id", o."payment_status" AS "paymentStatus", o."is_gift" AS "isGift",
              o."role_snapshot"->>'name' AS "role", o."gross_cents" AS "grossCents", o."currency",
              o."needs_refund" AS "needsRefund", o."created_at" AS "createdAt"
         FROM "orders" o JOIN "roles" r ON r."id" = o."role_id"
        WHERE r."project_id" = $1 ORDER BY o."created_at" DESC`,
      [projectId],
    );
    await this.audit.record({
      adminUserId: admin.id,
      action: 'view.project',
      targetType: 'project',
      targetId: projectId,
    });
    return {
      id: project.id,
      title: project.title,
      shortId: project.shortId,
      status: project.status,
      creatorId: project.creatorId,
      closesAt: project.closesAt,
      releaseEstimate: project.releaseEstimateCurrent,
      publishedAt: project.publishedAt,
      releasedAt: project.releasedAt,
      releaseUrl: project.releaseUrl,
      cancelledAt: project.cancelledAt,
      deletedAt: project.deletedAt ?? null,
      roles,
      orders: orders.map((o) => ({ ...o, ref: orderRef(o.id) })),
    };
  }

  /** Payment, gift, materials and fulfilment state, Stripe links and the email history of one order. */
  async order(admin: AdminUser, orderId: string) {
    const order = await this.db
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect([
        'o.buyerEmail',
        'o.stripePaymentIntentId',
        'o.stripeCheckoutSessionId',
        'o.stripeChargeId',
      ])
      .where('o.id = :orderId', { orderId })
      .getOne();
    if (!order) throw new NotFoundException('Order not found');
    const participant = await this.db
      .getRepository(Participant)
      .createQueryBuilder('p')
      .addSelect(['p.name', 'p.email'])
      .where('p.order_id = :orderId', { orderId })
      .getOne();
    const gift = order.isGift
      ? await this.db
          .getRepository(Gift)
          .createQueryBuilder('g')
          .addSelect(['g.recipientName', 'g.recipientEmail', 'g.message'])
          .where('g.order_id = :orderId', { orderId })
          .getOne()
      : null;
    const refund = await this.db.getRepository(Refund).findOneBy({ orderId });
    const [spot]: { spotNumber: number; state: string }[] = await this.db.query(
      `SELECT "spot_number" AS "spotNumber", "state" FROM "spots" WHERE "id" = $1`,
      [order.spotId],
    );
    const project = await this.db.getRepository(Project).findOne({
      where: { id: order.roleSnapshot.projectId },
      withDeleted: true,
    });
    const materials: { slot: string; version: number; accessState: string }[] = participant
      ? await this.db.query(
          `SELECT "slot", "version", "access_state" AS "accessState" FROM "materials"
            WHERE "participant_id" = $1 AND "verified_at" IS NOT NULL AND "deleted_at" IS NULL
            ORDER BY "slot", "version"`,
          [participant.id],
        )
      : [];
    const emails: unknown[] = await this.db.query(
      `SELECT "template", "status", "attempts", "last_error" AS "lastError", "idempotency_key" AS "key",
              "created_at" AS "createdAt", "updated_at" AS "updatedAt"
         FROM "email_events"
        WHERE "idempotency_key" LIKE '%' || $1 || '%'
           OR ($2::text IS NOT NULL AND "idempotency_key" LIKE '%' || $2 || '%')
        ORDER BY "created_at"`,
      [order.id, participant?.id ?? null],
    );
    await this.audit.record({
      adminUserId: admin.id,
      action: 'view.order',
      targetType: 'order',
      targetId: orderId,
    });
    const pi = order.stripePaymentIntentId;
    return {
      id: order.id,
      ref: orderRef(order.id),
      createdAt: order.createdAt,
      isGift: order.isGift,
      buyer: { name: order.buyerName, email: order.buyerEmail },
      role: order.roleSnapshot.name,
      project: {
        id: order.roleSnapshot.projectId,
        title: order.roleSnapshot.projectTitle,
        status: project?.status ?? null,
      },
      payment: {
        status: order.paymentStatus,
        needsRefund: order.needsRefund,
        grossCents: order.grossCents,
        commissionCents: order.commissionCents,
        stripeFeeCents: order.stripeFeeCents,
        refundedCents: order.refundedCents,
        netCents: order.netCents,
        currency: order.currency,
        stripePaymentIntentId: pi,
        stripeChargeId: order.stripeChargeId,
        stripeUrl: pi ? `${this.dashboard()}/payments/${pi}` : null,
      },
      refund: refund
        ? {
            id: refund.id,
            reason: refund.reason,
            status: refund.status,
            amountCents: refund.amountCents,
            attempts: refund.attempts,
            lastError: refund.lastError,
            stripeRefundId: refund.stripeRefundId,
          }
        : null,
      gift: gift
        ? {
            claimStatus: gift.claimStatus,
            claimExpiresAt: gift.claimExpiresAt,
            claimedAt: gift.claimedAt,
            tokenVersion: gift.tokenVersion,
            recipientName: gift.recipientName,
            recipientEmail: gift.recipientEmail,
            message: gift.message,
          }
        : null,
      participant: participant
        ? {
            id: participant.id,
            name: participant.name,
            email: participant.email,
            emailVerifiedAt: participant.emailVerifiedAt,
            materialsStatus: participant.materialsStatus,
            consentRecorded: participant.consentId !== null,
            // Slots and versions only; files open through the logged View materials action.
            materials,
          }
        : null,
      fulfilment: {
        spotNumber: spot?.spotNumber ?? null,
        spotState: spot?.state ?? null,
        payoutStatus: order.payoutStatus,
        eligibleAt: order.eligibleAt,
      },
      emails,
    };
  }

  /** The audit log, newest first, filtered by admin, target or action. `before` pages back by time. */
  async auditLog(filter: {
    adminUserId?: string;
    targetType?: string;
    targetId?: string;
    action?: string;
    before?: string;
  }) {
    const qb = this.db
      .getRepository(AdminAuditLog)
      .createQueryBuilder('a')
      .orderBy('a.createdAt', 'DESC')
      .addOrderBy('a.id', 'DESC')
      .limit(AUDIT_PAGE);
    if (filter.adminUserId) qb.andWhere('a.adminUserId = :a', { a: filter.adminUserId });
    if (filter.targetType) qb.andWhere('a.targetType = :t', { t: filter.targetType });
    if (filter.targetId) qb.andWhere('a.targetId = :ti', { ti: filter.targetId });
    if (filter.action) qb.andWhere('a.action = :ac', { ac: filter.action });
    if (filter.before) qb.andWhere('a.createdAt < :before', { before: new Date(filter.before) });
    const rows = await qb.getMany();
    const admins = await this.db.getRepository(User).find({
      where: { role: UserRole.Admin },
      select: { id: true, email: true },
    });
    const emailOf = new Map(admins.map((a) => [a.id, a.email]));
    return {
      entries: rows.map((r) => ({ ...r, adminEmail: emailOf.get(r.adminUserId) ?? null })),
      nextBefore: rows.length === AUDIT_PAGE ? rows[rows.length - 1].createdAt.toISOString() : null,
    };
  }

  // ---- Actions -------------------------------------------------------------------------------

  /** Sends an email again: a fresh cast link (F04) or the gift links (G01). */
  async resendEmail(
    admin: AdminUser,
    orderId: string,
    kind: 'cast_link' | 'gift_links',
    reason: string,
  ) {
    await this.db.transaction(async (em) => {
      const order = await this.lockOrder(em, orderId);
      if (kind === 'gift_links') {
        if (!order.isGift) throw conflict('not_a_gift', 'This order is not a gift.');
        assertPaid(order);
        await recordEvent(em, OrderEvent.GiftLinksResent, 'order', order.id, { by: 'admin' });
      } else {
        const participant = await this.castMember(em, order);
        await recordEvent(em, ParticipantEvent.CastLinkRequested, 'participant', participant.id, {
          by: 'admin',
        });
      }
      await this.audit.record(
        {
          adminUserId: admin.id,
          action: `email.resend.${kind}`,
          targetType: 'order',
          targetId: order.id,
          reason,
        },
        em,
      );
    });
    return { queued: true };
  }

  /**
   * Reissues a link: the old one stops working at once. `cast`: every cast link of the participant is revoked and
   * a fresh one goes out (F04). `gift`: the gift's token version moves on, so the old claim and management links
   * both die, and the buyer gets G10 with the new ones.
   */
  async reissueLink(admin: AdminUser, orderId: string, link: 'cast' | 'gift', reason: string) {
    await this.db.transaction(async (em) => {
      const order = await this.lockOrder(em, orderId);
      let details: Record<string, unknown> = {};
      if (link === 'cast') {
        const participant = await this.castMember(em, order);
        await this.castLinks.revokeAll(participant.id, em);
        await recordEvent(em, ParticipantEvent.CastLinkRequested, 'participant', participant.id, {
          by: 'admin',
        });
      } else {
        if (!order.isGift) throw conflict('not_a_gift', 'This order is not a gift.');
        assertPaid(order);
        const gift = await em
          .getRepository(Gift)
          .createQueryBuilder('g')
          .setLock('pessimistic_write')
          .where('g.order_id = :orderId', { orderId })
          .getOneOrFail();
        const version = gift.tokenVersion + 1;
        await em.update(Gift, gift.id, {
          tokenVersion: version,
          claimTokenHash: giftTokenHash(this.giftTokens, 'claim', gift.id, version),
          buyerTokenHash: giftTokenHash(this.giftTokens, 'manage', gift.id, version),
        });
        await recordEvent(em, OrderEvent.GiftLinksReissued, 'order', order.id, { version });
        details = { tokenVersion: version };
      }
      await this.audit.record(
        {
          adminUserId: admin.id,
          action: `link.reissue.${link}`,
          targetType: 'order',
          targetId: order.id,
          reason,
          details,
        },
        em,
      );
    });
    return { reissued: true };
  }

  /** Revokes a link without a replacement: every cast link, or an unclaimed gift's claim (F08 shows `revoked`). */
  async revokeLink(admin: AdminUser, orderId: string, link: 'cast' | 'gift_claim', reason: string) {
    await this.db.transaction(async (em) => {
      const order = await this.lockOrder(em, orderId);
      if (link === 'cast') {
        const participant = await em.findOneBy(Participant, { orderId: order.id });
        if (!participant) throw new NotFoundException('No participant on this order');
        await this.castLinks.revokeAll(participant.id, em);
      } else {
        if (!order.isGift) throw conflict('not_a_gift', 'This order is not a gift.');
        const revoked = await em
          .createQueryBuilder()
          .update(Gift)
          .set({ claimStatus: GiftClaimStatus.Revoked })
          .where('order_id = :orderId AND claim_status = :unclaimed', {
            orderId,
            unclaimed: GiftClaimStatus.Unclaimed,
          })
          .execute();
        if (!revoked.affected) {
          throw conflict('gift_not_unclaimed', 'Only an unclaimed gift link can be revoked.');
        }
      }
      await this.audit.record(
        {
          adminUserId: admin.id,
          action: `link.revoke.${link}`,
          targetType: 'order',
          targetId: order.id,
          reason,
        },
        em,
      );
    });
    return { revoked: true };
  }

  /**
   * Full or partial refund through the refund job (GR-24 path: Stripe idempotency key `refund:{orderId}`, X07 and
   * X08 to the buyer). One refund per order; a partial one keeps the fan in the cast.
   */
  async refund(admin: AdminUser, orderId: string, amountCents: number | undefined, reason: string) {
    const refund = await this.db.transaction(async (em) => {
      const order = await this.lockOrder(em, orderId);
      if (
        order.paymentStatus !== PaymentStatus.Paid &&
        order.paymentStatus !== PaymentStatus.Disputed
      ) {
        throw conflict('not_refundable', 'Only a paid order can be refunded.');
      }
      if (await inPendingPayout(em, orderId)) {
        // The transfer to the creator may be on its way (GR-40): refund once it settles or fails.
        throw conflict(
          'payout_in_progress',
          'A payout covering this order is being sent. Try again in a few minutes.',
        );
      }
      if (await em.getRepository(Refund).existsBy({ orderId })) {
        throw conflict(
          'refund_exists',
          'This order already has a refund. Use the Stripe dashboard.',
        );
      }
      if (amountCents !== undefined && amountCents > order.grossCents - order.refundedCents) {
        throw new UnprocessableEntityException({
          error: 'amount_too_high',
          max: order.grossCents - order.refundedCents,
        });
      }
      const created = await requestRefund(em, orderId, RefundReason.Admin, amountCents);
      if (!created) throw conflict('nothing_to_refund', 'Nothing is left to refund.');
      await this.audit.record(
        {
          adminUserId: admin.id,
          action: 'order.refund',
          targetType: 'order',
          targetId: orderId,
          reason,
          details: {
            refundId: created.id,
            amountCents: created.amountCents,
            currency: created.currency,
            partial: created.amountCents < order.grossCents - order.refundedCents,
          },
        },
        em,
      );
      return { created, paidOut: order.payoutStatus === PayoutStatus.Paid };
    });
    if (refund.paidOut) {
      // The creator was already paid for this order: recovering it is a separate admin step.
      await this.emails.alert(
        'refund_after_payout',
        `order ${orderId}`,
        `refund ${refund.created.id} of ${refund.created.amountCents} ${refund.created.currency}`,
      );
    }
    // Start it now; the refund job retries failures.
    await this.refunds.processDue({ orderIds: [orderId], limit: 1 }).catch(() => undefined);
    const latest = await this.db.getRepository(Refund).findOneByOrFail({ id: refund.created.id });
    return { refundId: latest.id, status: latest.status, amountCents: latest.amountCents };
  }

  /** Cancels a project on the creator's behalf, the GR-24 way (refunds, emails, materials revoked). */
  async cancelProject(admin: AdminUser, projectId: string, reason: string) {
    const project = await this.db.getRepository(Project).findOneBy({ id: projectId });
    if (!project) throw new NotFoundException('Project not found');
    if (project.status === ProjectStatus.Cancelled) {
      throw conflict('already_cancelled', 'This project is already cancelled.');
    }
    const result = await this.cancels.cancel(projectId, 'admin');
    await this.audit.record({
      adminUserId: admin.id,
      action: 'project.cancel',
      targetType: 'project',
      targetId: projectId,
      reason,
      details: { from: project.status, refunds: result.refundOrderIds?.length ?? 0 },
    });
    return { cancelled: true, refunds: result.refundOrderIds?.length ?? 0 };
  }

  /**
   * Restricts or lifts the restriction. Restricted (GR-32, Nai 11 Dec): no sign-in, sessions ended, no
   * publishing, public profile and casting pages hidden, no new purchases. Checkouts already open are released
   * (spot freed, Stripe session expired). Existing fans keep their casting links, materials and support.
   */
  async setRestricted(admin: AdminUser, creatorId: string, restricted: boolean, reason: string) {
    const pending = await this.db.transaction(async (em) => {
      const creator = await em
        .getRepository(Creator)
        .createQueryBuilder('c')
        .addSelect('c.userId')
        .setLock('pessimistic_write')
        .where('c.id = :creatorId', { creatorId })
        .getOne();
      if (!creator) throw new NotFoundException('Creator not found');
      await em.update(Creator, creator.id, { restrictedAt: restricted ? new Date() : null });
      if (restricted) {
        await this.tokens.revokeAll(ActionTokenPurpose.RefreshSession, creator.userId, em);
        await em
          .getRepository(User)
          .update(creator.userId, { sessionVersion: () => 'session_version + 1' });
      }
      await this.audit.record(
        {
          adminUserId: admin.id,
          action: restricted ? 'creator.restrict' : 'creator.unrestrict',
          targetType: 'creator',
          targetId: creator.id,
          reason,
        },
        em,
      );
      if (!restricted) return [];
      // Checkouts that started before the restriction (they held the creator row FOR SHARE, so all are
      // committed by now); none can start after it.
      const open: { id: string }[] = await em.query(
        `SELECT o."id" FROM "orders" o JOIN "roles" r ON r."id" = o."role_id"
           JOIN "projects" p ON p."id" = r."project_id"
          WHERE p."creator_id" = $1 AND o."payment_status" = 'pending'`,
        [creator.id],
      );
      return open.map((o) => o.id);
    });
    let released = 0;
    for (const orderId of pending) {
      if (await this.checkout.release(orderId, PaymentStatus.Expired, { notifyFan: false })) {
        released++;
      }
    }
    return { restricted, releasedCheckouts: released };
  }

  /** Records a manual payout (GR-26 ledger), optionally already paid with its Stripe transfer. */
  async recordPayout(
    admin: AdminUser,
    creatorId: string,
    input: { orderIds: string[]; stripeTransferId?: string | null; reason: string },
  ) {
    const payout = await this.payouts.record({
      adminUserId: admin.id,
      creatorId,
      orderIds: input.orderIds,
      stripeTransferId: input.stripeTransferId ?? null,
    });
    await this.audit.record({
      adminUserId: admin.id,
      action: 'payout.record',
      targetType: 'creator',
      targetId: creatorId,
      reason: input.reason,
      details: {
        payoutId: payout.id,
        amountCents: payout.amountCents,
        orders: payout.orderIds.length,
      },
    });
    return payout;
  }

  async markPayoutPaid(
    admin: AdminUser,
    payoutId: string,
    stripeTransferId: string | null,
    reason: string,
  ) {
    const payout = await this.payouts.markPaid(payoutId, stripeTransferId);
    await this.audit.record({
      adminUserId: admin.id,
      action: 'payout.mark_paid',
      targetType: 'creator',
      targetId: payout.creatorId,
      reason,
      details: { payoutId },
    });
    return payout;
  }

  /** Pauses or resumes automatic payouts for a creator (GR-40). Earnings keep becoming eligible meanwhile. */
  async setPayoutsPaused(admin: AdminUser, creatorId: string, paused: boolean, reason: string) {
    return this.db.transaction(async (em) => {
      const [row]: { pausedAt: Date | null }[] = await em.query(
        `SELECT "payouts_paused_at" AS "pausedAt" FROM "creators" WHERE "id" = $1 FOR UPDATE`,
        [creatorId],
      );
      if (!row) throw new NotFoundException('Creator not found');
      if (paused !== !!row.pausedAt) {
        await em.query(
          `UPDATE "creators" SET "payouts_paused_at" = ${paused ? 'now()' : 'NULL'} WHERE "id" = $1`,
          [creatorId],
        );
        await this.audit.record(
          {
            adminUserId: admin.id,
            action: paused ? 'creator.payouts_pause' : 'creator.payouts_resume',
            targetType: 'creator',
            targetId: creatorId,
            reason,
            details: {},
          },
          em,
        );
      }
      return { payoutsPaused: paused };
    });
  }

  /**
   * Holds one order's earnings out of payouts (a complaint, a suspected problem) or releases the hold (GR-40).
   * Released orders go back to `eligible` when their review window has passed, else to `pending`.
   */
  async setPayoutHold(admin: AdminUser, orderId: string, held: boolean, reason: string) {
    return this.db.transaction(async (em) => {
      const order = await this.lockOrder(em, orderId);
      if (order.payoutStatus === PayoutStatus.Paid) {
        throw conflict('payout_paid', 'This order was already paid out.');
      }
      if (await inPendingPayout(em, orderId)) {
        throw conflict(
          'payout_in_progress',
          'A payout covering this order is being sent. Try again in a few minutes.',
        );
      }
      const from = order.payoutStatus;
      let to: PayoutStatus = from;
      if (held) to = PayoutStatus.Held;
      else if (from === PayoutStatus.Held) {
        to =
          order.eligibleAt && order.eligibleAt.getTime() <= Date.now()
            ? PayoutStatus.Eligible
            : PayoutStatus.Pending;
      }
      if (to !== from) {
        await em.update(Order, order.id, { payoutStatus: to });
        await this.audit.record(
          {
            adminUserId: admin.id,
            action: held ? 'order.payout_hold' : 'order.payout_release',
            targetType: 'order',
            targetId: orderId,
            reason,
            details: { from, to },
          },
          em,
        );
      }
      return { payoutStatus: to };
    });
  }

  /** Retries a failed automatic payout now: its held orders become eligible again and the job pays the creator. */
  async retryPayout(admin: AdminUser, payoutId: string, reason: string) {
    const creatorId = await this.db.transaction(async (em) => {
      const [payout]: { creatorId: string; status: string; orderIds: string[] }[] = await em.query(
        `SELECT "creator_id" AS "creatorId", "status", "order_ids" AS "orderIds"
           FROM "payouts" WHERE "id" = $1 FOR UPDATE`,
        [payoutId],
      );
      if (!payout) throw new NotFoundException('Payout not found');
      if (payout.status !== 'failed') {
        throw conflict('payout_not_failed', 'Only a failed payout can be retried.');
      }
      const [released]: [{ id: string }[], number] = await em.query(
        `UPDATE "orders" SET "payout_status" = 'eligible', "updated_at" = now()
          WHERE "id" = ANY($1::uuid[]) AND "payout_status" = 'held'
            AND "eligible_at" IS NOT NULL AND "eligible_at" <= now()
          RETURNING "id"`,
        [payout.orderIds],
      );
      if (!released.length) {
        throw conflict('nothing_to_retry', 'No order of this payout is still held.');
      }
      await this.audit.record(
        {
          adminUserId: admin.id,
          action: 'payout.retry',
          targetType: 'creator',
          targetId: payout.creatorId,
          reason,
          details: { payoutId, released: released.length },
        },
        em,
      );
      return payout.creatorId;
    });
    const result = await this.payoutJob.run({ creatorId });
    return { retried: true, ...result };
  }

  /** The explicit, logged View materials action: 5-minute links to each current file. */
  async viewMaterials(admin: AdminUser, participantId: string, reason: string) {
    const participant = await this.db.getRepository(Participant).findOneBy({ id: participantId });
    if (!participant) throw new NotFoundException('Participant not found');
    const files = await this.db.getRepository(Material).find({
      where: { participantId },
      order: { slot: 'ASC', version: 'DESC' },
    });
    const current = files.filter(
      (m) => m.verifiedAt && m.accessState !== 'deleted' && m.accessState !== 'superseded',
    );
    await this.audit.record({
      adminUserId: admin.id,
      action: 'materials.view',
      targetType: 'participant',
      targetId: participantId,
      reason,
      details: { files: current.length },
    });
    const actor = { kind: 'admin' as const, userId: admin.id };
    return {
      participantId,
      files: await Promise.all(
        current.map(async (m) => ({
          id: m.id,
          slot: m.slot,
          version: m.version,
          mime: m.mime,
          accessState: m.accessState,
          // Never a link to a file the malware scan has not cleared (GR-39).
          url:
            m.accessState === MaterialAccessState.PendingScan
              ? null
              : (await this.media.createDownloadUrl(m.id, actor, 'original')).url,
        })),
      ),
    };
  }

  // ---- Helpers -------------------------------------------------------------------------------

  private async lockOrder(em: EntityManager, orderId: string): Promise<Order> {
    const order = await em
      .getRepository(Order)
      .createQueryBuilder('o')
      .setLock('pessimistic_write')
      .where('o.id = :orderId', { orderId })
      .getOne();
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  /** The order's cast member, who must have an email and a paid order to receive a link. */
  private async castMember(em: EntityManager, order: Order): Promise<Participant> {
    assertPaid(order);
    const participant = await em
      .getRepository(Participant)
      .createQueryBuilder('p')
      .addSelect('p.email')
      .where('p.order_id = :orderId', { orderId: order.id })
      .getOne();
    if (!participant?.email) {
      throw conflict('no_cast_member', 'This order has no cast member with an email yet.');
    }
    return participant;
  }

  private dashboard(): string {
    const live = this.stripe.secretKey?.startsWith('sk_live_') ?? false;
    return live ? 'https://dashboard.stripe.com' : 'https://dashboard.stripe.com/test';
  }
}

function conflict(error: string, message: string) {
  return new ConflictException({ error, message });
}

/** The order is in an automatic payout whose transfer is not settled yet (GR-40). */
async function inPendingPayout(em: EntityManager, orderId: string): Promise<boolean> {
  const rows: unknown[] = await em.query(
    `SELECT 1 FROM "payouts" WHERE "order_ids" @> ARRAY[$1::uuid] AND "status" = 'pending'`,
    [orderId],
  );
  return rows.length > 0;
}

function assertPaid(order: Order) {
  if (order.paymentStatus !== PaymentStatus.Paid || order.needsRefund) {
    throw conflict('order_not_paid', 'This order is not paid.');
  }
}
