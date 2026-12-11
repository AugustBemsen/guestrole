import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ActionTokenPurpose,
  CHECKOUT_CREATE_GRACE_SECONDS,
  MaterialsStatus,
  ORDER_VIEW_TTL_SECONDS,
  PaymentStatus,
  RESERVATION_TTL_MINUTES,
  RESERVATION_WEBHOOK_GRACE_SECONDS,
  SpotState,
} from '@guestrole/shared';
import { DataSource, type EntityManager } from 'typeorm';
import { ActionTokensService } from '../auth/action-tokens.service';
import { Creator } from '../creators/creator.entity';
import { assertCreatorSelling } from '../creators/creator-availability';
import { rolePagePath } from '../creators/slug';
import { EmailService } from '../emails/email.service';
import { Order, type RoleSnapshot } from '../orders/entities/order.entity';
import { Participant } from '../orders/entities/participant.entity';
import { assertCastingOpen, ParticipantsService } from '../participants/participants.service';
import { Project } from '../projects/entities/project.entity';
import { Role } from '../roles/entities/role.entity';
import { Spot } from '../roles/entities/spot.entity';
import { StripeGateway } from '../stripe/stripe.gateway';
import { OrderEvent, recordEvent } from '../events/domain-events';
import { commissionCents } from './pricing';

export interface CheckoutResult {
  orderId: string;
  /** Stripe Checkout URL to redirect the browser to. */
  url: string;
  /** When the fan's hold on the spot ends on Stripe's side. */
  expiresAt: Date;
  reused: boolean;
}

export interface CancelResult {
  released: boolean;
  /** Stripe already took the payment; the fan should wait for the confirmation. */
  paymentProcessing?: boolean;
  orderId?: string;
}

interface Reservation {
  order: Order;
  role: Role;
  project: Project;
  creator: Creator;
  stripeExpiresAt: Date;
  orderViewToken: string;
}

/**
 * Checkout with atomic spot reservation (GR-14). The server decides price,
 * commission and inventory; the request body is never read. One spot row is
 * locked with SKIP LOCKED, so concurrent buyers of the last spot get exactly
 * one order and the rest a sold-out answer.
 */
@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly participants: ParticipantsService,
    private readonly stripe: StripeGateway,
    private readonly tokens: ActionTokensService,
    private readonly emails: EmailService,
  ) {}

  async checkout(participantId: string, now = new Date()): Promise<CheckoutResult> {
    const existing = await this.reuseOpenSession(participantId, now);
    if (existing) return existing;

    const reservation = await this.db.transaction((em) => this.reserve(em, participantId, now));
    const { order } = reservation;
    try {
      const session = await this.stripe.createCheckoutSession({
        orderId: order.id,
        amountCents: order.grossCents,
        currency: order.currency,
        productName: productName(reservation.role, reservation.project),
        customerEmail: order.buyerEmail,
        expiresAt: reservation.stripeExpiresAt,
        successUrl: this.emails.webUrl(
          `/order/${order.id}/status?t=${encodeURIComponent(reservation.orderViewToken)}`,
        ),
        cancelUrl: this.emails.webUrl(
          `${rolePagePath(reservation.creator.slug, reservation.project.shortId, reservation.role.id)}/checkout?cancelled=1`,
        ),
      });
      await this.db.getRepository(Order).update(order.id, { stripeCheckoutSessionId: session.id });
      return {
        orderId: order.id,
        url: session.url!,
        expiresAt: reservation.stripeExpiresAt,
        reused: false,
      };
    } catch (err) {
      this.logger.error(`Stripe session failed for order ${order.id}`, (err as Error).message);
      await this.release(order.id, PaymentStatus.Failed);
      throw new BadGatewayException({
        error: 'payment_provider_error',
        message: 'We could not start the payment. Please try again.',
      });
    }
  }

  /**
   * Cancel URL (F05 `?cancelled=1`): releases the participant's pending
   * reservation so they can retry. The Stripe session is expired first: if
   * Stripe says it was already paid (the fan paid in another tab), the
   * reservation stays and the paid webhook completes it.
   */
  async cancel(participantId: string): Promise<CancelResult> {
    const participant = await this.db.getRepository(Participant).findOneBy({ id: participantId });
    if (!participant?.orderId) return { released: false };
    return this.cancelOrder(participant.orderId);
  }

  /** Cancel of one pending order (fan or gift checkout). */
  async cancelOrder(orderId: string): Promise<CancelResult> {
    const order = await this.db
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect('o.stripeCheckoutSessionId')
      .where('o.id = :id', { id: orderId })
      .getOne();
    if (!order || order.paymentStatus !== PaymentStatus.Pending) return { released: false };

    const sessionId = order.stripeCheckoutSessionId;
    if (sessionId) {
      try {
        await this.stripe.expireCheckoutSession(sessionId);
      } catch (err) {
        const session = await this.stripe.retrieveCheckoutSession(sessionId).catch(() => null);
        if (session?.status === 'complete') {
          return { released: false, paymentProcessing: true, orderId: order.id };
        }
        // Unknown state: release anyway. If a payment still lands, the webhook
        // gives it a free spot or refunds it (GR-15).
        this.logger.warn(
          `Could not expire Stripe session of order ${order.id}: ${(err as Error).message}`,
        );
      }
    }
    // The fan chose to leave Stripe, so no "payment not completed" email.
    const released = await this.release(order.id, PaymentStatus.Expired, {
      notifyFan: false,
      expireSession: false,
    });
    return { released };
  }

  /**
   * Frees a pending order's spot and expires its Stripe session. Only a
   * pending order is touched, so a paid order is never released. Returns true
   * if this call released it. `expireSession: false` when the caller already
   * expired the Stripe session.
   */
  async release(
    orderId: string,
    status: PaymentStatus = PaymentStatus.Expired,
    options: { notifyFan?: boolean; expireSession?: boolean } = {},
  ): Promise<boolean> {
    const result = await this.db.transaction((em) => releaseOrder(em, orderId, status, options));
    if (!result.released) return false;
    if (result.sessionId && options.expireSession !== false) {
      // Best effort: an open session must not take a payment for a released spot.
      await this.stripe.expireCheckoutSession(result.sessionId).catch((err: Error) => {
        this.logger.warn(`Could not expire Stripe session of order ${orderId}: ${err.message}`);
      });
    }
    return true;
  }

  /** Returning to Pay with an unexpired session reuses it instead of reserving again. */
  private async reuseOpenSession(participantId: string, now: Date): Promise<CheckoutResult | null> {
    const participant = await this.db.getRepository(Participant).findOneBy({ id: participantId });
    if (!participant?.orderId) return null;
    const order = await this.db
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect('o.stripeCheckoutSessionId')
      .where('o.id = :id', { id: participant.orderId })
      .getOne();
    if (!order) return null;
    if (order.paymentStatus === PaymentStatus.Paid) {
      throw new ConflictException({ error: 'already_paid', orderId: order.id });
    }
    if (order.paymentStatus !== PaymentStatus.Pending) return null;

    // Past the deadline an open session must not be handed back (GR-23): free the spot and refuse.
    const project = await this.db
      .getRepository(Project)
      .createQueryBuilder('p')
      .innerJoin(Role, 'r', 'r.project_id = p.id')
      .where('r.id = :roleId', { roleId: order.roleId })
      .withDeleted()
      .getOne();
    try {
      if (!project) throw new ConflictException({ error: 'project_closed' });
      assertCastingOpen(project, now);
    } catch (err) {
      await this.release(order.id, PaymentStatus.Expired, { notifyFan: false });
      throw err;
    }

    if (order.stripeCheckoutSessionId) {
      const session = await this.stripe.retrieveCheckoutSession(order.stripeCheckoutSessionId);
      if (session.status === 'open' && session.url && session.expiresAt > now) {
        return { orderId: order.id, url: session.url, expiresAt: session.expiresAt, reused: true };
      }
      if (session.status === 'complete') {
        // Paid on Stripe; the webhook (GR-15) has not landed yet.
        throw new ConflictException({ error: 'payment_processing', orderId: order.id });
      }
    }
    // Expired session, or a session that was never created: free the spot and start over.
    await this.release(order.id, PaymentStatus.Expired);
    return null;
  }

  private async reserve(em: EntityManager, participantId: string, now: Date): Promise<Reservation> {
    // One checkout at a time per participant (double clicks, two tabs).
    const participant = await em
      .getRepository(Participant)
      .createQueryBuilder('p')
      .addSelect(['p.name', 'p.email'])
      .setLock('pessimistic_write')
      .where('p.id = :participantId', { participantId })
      .getOneOrFail();
    if (participant.orderId) {
      const live = await em.findOne(Order, {
        where: { id: participant.orderId },
        select: { id: true, paymentStatus: true },
      });
      if (
        live &&
        (live.paymentStatus === PaymentStatus.Pending || live.paymentStatus === PaymentStatus.Paid)
      ) {
        throw new ConflictException({ error: 'checkout_in_progress', orderId: live.id });
      }
    }

    // Shares the role row with other buyers but waits for, and blocks, a creator
    // edit, so the price read below is the one the order is made at (GR-17).
    await em.query(`SELECT "id" FROM "roles" WHERE "id" = $1 FOR SHARE`, [participant.roleId]);
    const role = await em.findOneBy(Role, { id: participant.roleId });
    if (!role) {
      // The creator deleted the role after this draft started (GR-19).
      throw new ConflictException({
        error: 'role_unavailable',
        message: 'This role is no longer available.',
      });
    }
    // FOR SHARE: Finish casting holds the project FOR UPDATE while it releases
    // pending orders (GR-23), so a reservation either lands before the close
    // (and is released by it) or sees the closed project. Never one in between.
    await em.query(`SELECT "id" FROM "projects" WHERE "id" = $1 FOR SHARE`, [role.projectId]);
    const project = await em.findOneByOrFail(Project, { id: role.projectId });
    assertCastingOpen(project, now);
    await assertCreatorSelling(em, project.creatorId);

    const draft = await this.participants.getDraft(participantId, em);
    if (!draft.completeness.complete) {
      throw new UnprocessableEntityException({
        error: 'draft_incomplete',
        completeness: draft.completeness,
      });
    }

    const { spotId, stripeExpiresAt, reservedUntil } = await lockFreeSpot(em, role.id, now);
    const creator = await em.findOneByOrFail(Creator, { id: project.creatorId });

    const order = await em.save(Order, {
      roleId: role.id,
      spotId,
      participantId: participant.id,
      isGift: false,
      buyerName: participant.name ?? '',
      buyerEmail: participant.email ?? '',
      roleSnapshot: snapshot(role, project, creator),
      grossCents: role.priceCents,
      commissionCents: commissionCents(role.priceCents),
      currency: role.currency,
      paymentStatus: PaymentStatus.Pending,
      reservationExpiresAt: reservedUntil,
    });
    await em.update(Spot, spotId, { state: SpotState.Reserved, orderId: order.id, reservedUntil });
    await em.update(Participant, participant.id, {
      orderId: order.id,
      materialsStatus: MaterialsStatus.Submitted,
    });
    const { token } = await this.tokens.issue(
      ActionTokenPurpose.OrderView,
      order.id,
      ORDER_VIEW_TTL_SECONDS,
      em,
    );
    return { order, role, project, creator, stripeExpiresAt, orderViewToken: token };
  }
}

/**
 * Locks the first free spot of a role (SKIP LOCKED, so concurrent buyers of the last spot get one order and a
 * sold-out answer) and works out the hold times. The caller reserves it for its order.
 */
export async function lockFreeSpot(
  em: EntityManager,
  roleId: string,
  now: Date,
): Promise<{ spotId: string; stripeExpiresAt: Date; reservedUntil: Date }> {
  const spots: { id: string }[] = await em.query(
    `SELECT "id" FROM "spots"
      WHERE "role_id" = $1 AND "state" = 'available'
      ORDER BY "spot_number"
      LIMIT 1
      FOR UPDATE SKIP LOCKED`,
    [roleId],
  );
  if (!spots.length) {
    throw new ConflictException({
      error: 'sold_out',
      message: 'Someone just took the last spot for this role.',
    });
  }
  const stripeExpiresAt = new Date(
    now.getTime() + RESERVATION_TTL_MINUTES * 60_000 + CHECKOUT_CREATE_GRACE_SECONDS * 1000,
  );
  const reservedUntil = new Date(
    stripeExpiresAt.getTime() + RESERVATION_WEBHOOK_GRACE_SECONDS * 1000,
  );
  return { spotId: spots[0].id, stripeExpiresAt, reservedUntil };
}

export function productName(role: Role, project: Project): string {
  return project.title ? `${role.name} in ${project.title}` : role.name;
}

export function snapshot(role: Role, project: Project, creator: Creator): RoleSnapshot {
  return {
    roleId: role.id,
    projectId: project.id,
    name: role.name,
    typeLabel: role.typeLabel,
    description: role.description,
    promisedAppearance: role.promisedAppearance,
    priceCents: role.priceCents,
    currency: role.currency,
    projectTitle: project.title,
    creatorDisplayName: creator.displayName,
    releaseEstimate: project.releaseEstimateCurrent,
  };
}

/**
 * Releases a pending order inside the caller's transaction: status to
 * expired or failed, spot back to available if this order still holds it.
 * With notifyFan and a started Stripe session, F03 goes out through the outbox.
 */
export async function releaseOrder(
  em: EntityManager,
  orderId: string,
  status: PaymentStatus,
  options: { notifyFan?: boolean } = {},
): Promise<{ released: boolean; sessionId: string | null }> {
  const order = await em
    .getRepository(Order)
    .createQueryBuilder('o')
    .addSelect('o.stripeCheckoutSessionId')
    .setLock('pessimistic_write')
    .where('o.id = :orderId', { orderId })
    .getOne();
  if (!order || order.paymentStatus !== PaymentStatus.Pending) {
    return { released: false, sessionId: null };
  }
  await em.update(Order, order.id, { paymentStatus: status });
  await em
    .createQueryBuilder()
    .update(Spot)
    .set({ state: SpotState.Available, orderId: null, reservedUntil: null })
    .where('id = :spotId AND order_id = :orderId AND state = :reserved', {
      spotId: order.spotId,
      orderId: order.id,
      reserved: SpotState.Reserved,
    })
    .execute();
  const sessionId = order.stripeCheckoutSessionId ?? null;
  if (sessionId && options.notifyFan !== false) {
    await recordEvent(em, OrderEvent.PaymentNotCompleted, 'order', order.id);
  }
  return { released: true, sessionId };
}
