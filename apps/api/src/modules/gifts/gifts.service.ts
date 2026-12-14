import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ActionTokenPurpose,
  GIFT_RESEND_WINDOW_SECONDS,
  GiftClaimStatus,
  MaterialsStatus,
  ORDER_VIEW_TTL_SECONDS,
  PaymentStatus,
  RefundStatus,
} from '@guestrole/shared';
import { DataSource, In } from 'typeorm';
import { ActionTokensService, hashToken } from '../auth/action-tokens.service';
import { CASTING_CONFIG, type CastingConfig } from '../casting/casting.config';
import {
  CheckoutService,
  type CancelResult,
  type CheckoutResult,
  lockFreeSpot,
  productName,
  snapshot,
} from '../checkout/checkout.service';
import { commissionCents } from '../checkout/pricing';
import { Creator } from '../creators/creator.entity';
import { assertCreatorSelling } from '../creators/creator-availability';
import { rolePagePath } from '../creators/slug';
import { EmailService } from '../emails/email.service';
import { OrderEvent, recordEvent } from '../events/domain-events';
import { Order } from '../orders/entities/order.entity';
import { Participant } from '../orders/entities/participant.entity';
import { assertCastingOpen } from '../participants/participants.service';
import { Refund } from '../payments/entities/refund.entity';
import { orderRef, viewStatus, type OrderViewStatus } from '../payments/order-status.service';
import { Project } from '../projects/entities/project.entity';
import { Role } from '../roles/entities/role.entity';
import { Spot } from '../roles/entities/spot.entity';
import { SpotState } from '@guestrole/shared';
import { StripeGateway } from '../stripe/stripe.gateway';
import { Gift } from './entities/gift.entity';
import {
  claimPath,
  GIFT_TOKENS_CONFIG,
  type GiftTokensConfig,
  giftToken,
  giftTokenHash,
} from './gift-tokens';
import type { GiftCheckoutDto } from './gifts.dto';

/** What the buyer sees on F07. Never the recipient's email, photos or casting page. */
export interface GiftManageView {
  orderRef: string;
  /** The buyer chose the role, so they may see it (the recipient may not). */
  role: string;
  project: string | null;
  creator: string;
  projectStatus: string;
  recipientName: string | null;
  message: string | null;
  /** `expired` once an unclaimed gift is past `claimExpiresAt`. */
  claimStatus: GiftClaimStatus;
  claimExpiresAt: string | null;
  /** The recipient's photos and consent are complete (GR-30 claim flow). */
  materialsReady: boolean;
  /** The payment state: refunding or refunded when the project was cancelled or the payment came too late. */
  payment: OrderViewStatus;
  /** Only while the gift can still be claimed. */
  claimUrl: string | null;
  amountCents: number;
  currency: string;
  /** When the buyer may ask for G01 again; null when they can now. */
  resendAvailableAt: string | null;
}

/**
 * Mystery gift purchase (GR-29). The buyer pays once, without materials; the
 * webhook sells the spot, creates the recipient's (empty) participant and
 * starts the claim window. The buyer gets G01 with the claim link to share and
 * a private management link (F07). Links come from gift-tokens.ts.
 */
@Injectable()
export class GiftsService {
  private readonly logger = new Logger(GiftsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly checkoutService: CheckoutService,
    private readonly stripe: StripeGateway,
    private readonly tokens: ActionTokensService,
    private readonly emails: EmailService,
    @Inject(CASTING_CONFIG) private readonly casting: CastingConfig,
    @Inject(GIFT_TOKENS_CONFIG) private readonly giftTokens: GiftTokensConfig,
  ) {}

  async checkout(dto: GiftCheckoutDto, now = new Date()): Promise<CheckoutResult> {
    if (!this.casting.giftsEnabled) {
      throw new NotFoundException({ error: 'gifts_disabled', message: 'Gifts are not available.' });
    }
    const reused = await this.reuse(dto.checkoutKey, now);
    if (reused) return reused;

    const r = await this.db.transaction(async (em) => {
      // Same lock order as the fan checkout: role, then project, both FOR SHARE (GR-17, GR-23).
      await em.query(`SELECT "id" FROM "roles" WHERE "id" = $1 FOR SHARE`, [dto.roleId]);
      const role = await em.findOneBy(Role, { id: dto.roleId });
      if (!role) {
        throw new NotFoundException({ error: 'role_unavailable', message: 'Role not found.' });
      }
      await em.query(`SELECT "id" FROM "projects" WHERE "id" = $1 FOR SHARE`, [role.projectId]);
      const project = await em.findOneByOrFail(Project, { id: role.projectId });
      assertCastingOpen(project, now);
      await assertCreatorSelling(em, project.creatorId);
      const creator = await em.findOneByOrFail(Creator, { id: project.creatorId });
      const { spotId, stripeExpiresAt, reservedUntil } = await lockFreeSpot(em, role.id, now);

      const order = await em.save(Order, {
        roleId: role.id,
        spotId,
        participantId: null,
        isGift: true,
        buyerName: dto.buyerName,
        buyerEmail: dto.buyerEmail,
        roleSnapshot: snapshot(role, project, creator),
        grossCents: role.priceCents,
        commissionCents: commissionCents(role.priceCents),
        currency: role.currency,
        paymentStatus: PaymentStatus.Pending,
        reservationExpiresAt: reservedUntil,
      });
      await em.update(Spot, spotId, {
        state: SpotState.Reserved,
        orderId: order.id,
        reservedUntil,
      });
      const gift = await em.save(Gift, {
        orderId: order.id,
        checkoutKey: dto.checkoutKey,
        recipientName: dto.recipientName,
        recipientEmail: dto.recipientEmail ?? null,
        message: dto.message ?? null,
        acknowledgedAt: now,
        claimStatus: GiftClaimStatus.Unclaimed,
        tokenVersion: 0,
      });
      // Hashes only; the links work once the payment is confirmed (claim window starts then).
      await em.update(Gift, gift.id, {
        claimTokenHash: giftTokenHash(this.giftTokens, 'claim', gift.id, 0),
        buyerTokenHash: giftTokenHash(this.giftTokens, 'manage', gift.id, 0),
      });
      const { token } = await this.tokens.issue(
        ActionTokenPurpose.OrderView,
        order.id,
        ORDER_VIEW_TTL_SECONDS,
        em,
      );
      return { order, role, project, creator, stripeExpiresAt, orderViewToken: token };
    });

    try {
      const session = await this.stripe.createCheckoutSession({
        orderId: r.order.id,
        amountCents: r.order.grossCents,
        currency: r.order.currency,
        productName: `Gift: ${productName(r.role, r.project)}`,
        customerEmail: r.order.buyerEmail,
        expiresAt: r.stripeExpiresAt,
        successUrl: this.emails.webUrl(
          `/order/${r.order.id}/status?t=${encodeURIComponent(r.orderViewToken)}`,
        ),
        cancelUrl: this.emails.webUrl(
          `${rolePagePath(r.creator.slug, r.project.shortId, r.role.id)}/gift?cancelled=1&k=${dto.checkoutKey}`,
        ),
      });
      await this.db
        .getRepository(Order)
        .update(r.order.id, { stripeCheckoutSessionId: session.id });
      return {
        orderId: r.order.id,
        url: session.url!,
        expiresAt: r.stripeExpiresAt,
        reused: false,
      };
    } catch (err) {
      this.logger.error(
        `Stripe session failed for gift order ${r.order.id}`,
        (err as Error).message,
      );
      await this.checkoutService.release(r.order.id, PaymentStatus.Failed);
      await this.freeCheckoutKey(r.order.id);
      throw new BadGatewayException({
        error: 'payment_provider_error',
        message: 'We could not start the payment. Please try again.',
      });
    }
  }

  /** The buyer came back from Stripe with `?cancelled=1`: release the spot. */
  async cancel(checkoutKey: string): Promise<CancelResult> {
    const gift = await this.byCheckoutKey(checkoutKey);
    if (!gift) return { released: false };
    const result = await this.checkoutService.cancelOrder(gift.orderId);
    if (result.released) await this.freeCheckoutKey(gift.orderId);
    return result;
  }

  /** F07 by the management token. 404 for anything else, a claim token included. */
  async manage(rawToken: string, now = new Date()): Promise<GiftManageView> {
    const { gift, order } = await this.byManageToken(rawToken);
    const project = await this.db.getRepository(Project).findOne({
      where: { id: order.roleSnapshot.projectId },
      withDeleted: true,
    });
    const participant = await this.db.getRepository(Participant).findOneBy({ orderId: order.id });
    const refundOwed = await this.db.getRepository(Refund).existsBy({
      orderId: order.id,
      status: In([RefundStatus.Pending, RefundStatus.Requested]),
    });
    const payment = viewStatus(order, refundOwed);
    const claimStatus = effectiveClaimStatus(gift, now);
    const claimable = payment === 'paid' && claimStatus === GiftClaimStatus.Unclaimed;
    const resendAt = gift.lastResentAt
      ? new Date(gift.lastResentAt.getTime() + GIFT_RESEND_WINDOW_SECONDS * 1000)
      : null;
    return {
      orderRef: orderRef(order.id),
      role: order.roleSnapshot.name,
      project: order.roleSnapshot.projectTitle,
      creator: order.roleSnapshot.creatorDisplayName,
      projectStatus: project?.status ?? 'cancelled',
      recipientName: gift.recipientName,
      message: gift.message,
      claimStatus,
      claimExpiresAt: gift.claimExpiresAt?.toISOString() ?? null,
      materialsReady:
        !!participant &&
        participant.consentId !== null &&
        participant.materialsStatus !== MaterialsStatus.Incomplete,
      payment,
      claimUrl: claimable ? this.claimUrl(gift) : null,
      amountCents: order.grossCents,
      currency: order.currency,
      resendAvailableAt: resendAt && resendAt > now ? resendAt.toISOString() : null,
    };
  }

  /** F07 "Resend email": G01 to the buyer again, at most once per GIFT_RESEND_WINDOW_SECONDS. */
  async resend(
    rawToken: string,
    now = new Date(),
  ): Promise<{ sent: boolean; resendAvailableAt: string }> {
    const { gift, order } = await this.byManageToken(rawToken);
    if (viewStatus(order) !== 'paid') {
      throw new ConflictException({
        error: 'gift_not_active',
        message: 'This gift is not active.',
      });
    }
    const windowStart = new Date(now.getTime() - GIFT_RESEND_WINDOW_SECONDS * 1000);
    const claimed = await this.db
      .createQueryBuilder()
      .update(Gift)
      .set({ lastResentAt: now })
      .where('id = :id AND (last_resent_at IS NULL OR last_resent_at <= :windowStart)', {
        id: gift.id,
        windowStart,
      })
      .execute();
    const next = new Date(
      (claimed.affected ? now : gift.lastResentAt!).getTime() + GIFT_RESEND_WINDOW_SECONDS * 1000,
    );
    if (!claimed.affected) return { sent: false, resendAvailableAt: next.toISOString() };
    await this.db.transaction((em) =>
      recordEvent(em, OrderEvent.GiftLinksResent, 'order', order.id, { at: now.toISOString() }),
    );
    return { sent: true, resendAvailableAt: next.toISOString() };
  }

  /** The claim link while it can still be used (F06, F07, G01). */
  claimUrl(gift: Pick<Gift, 'id' | 'tokenVersion'>): string {
    return this.emails.webUrl(
      claimPath(giftToken(this.giftTokens, 'claim', gift.id, gift.tokenVersion)),
    );
  }

  /** An earlier submit with the same key: hand back its open session, or let a new checkout start. */
  private async reuse(checkoutKey: string, now: Date): Promise<CheckoutResult | null> {
    const gift = await this.byCheckoutKey(checkoutKey);
    if (!gift) return null;
    const order = await this.db
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect('o.stripeCheckoutSessionId')
      .where('o.id = :id', { id: gift.orderId })
      .getOneOrFail();
    if (order.paymentStatus === PaymentStatus.Paid) {
      throw new ConflictException({ error: 'already_paid', orderId: order.id });
    }
    if (order.paymentStatus === PaymentStatus.Pending && order.stripeCheckoutSessionId) {
      const session = await this.stripe.retrieveCheckoutSession(order.stripeCheckoutSessionId);
      if (session.status === 'open' && session.url && session.expiresAt > now) {
        return { orderId: order.id, url: session.url, expiresAt: session.expiresAt, reused: true };
      }
      if (session.status === 'complete') {
        throw new ConflictException({ error: 'payment_processing', orderId: order.id });
      }
    }
    // Ended or never started: free that spot and the key, then start over.
    await this.checkoutService.release(order.id, PaymentStatus.Expired, { notifyFan: false });
    await this.freeCheckoutKey(order.id);
    return null;
  }

  private byCheckoutKey(checkoutKey: string) {
    return this.db
      .getRepository(Gift)
      .createQueryBuilder('g')
      .where('g.checkout_key = :checkoutKey', { checkoutKey })
      .getOne();
  }

  /** A gift whose checkout ended keeps its row (for the order) but gives the key back. */
  private async freeCheckoutKey(orderId: string) {
    await this.db.getRepository(Gift).update({ orderId }, { checkoutKey: null });
  }

  private async byManageToken(rawToken: string): Promise<{ gift: Gift; order: Order }> {
    const notFound = () =>
      new NotFoundException({ error: 'link_invalid', message: 'This gift link is not valid.' });
    if (!rawToken || rawToken.length > 100) throw notFound();
    const gift = await this.db
      .getRepository(Gift)
      .createQueryBuilder('g')
      .addSelect(['g.recipientName', 'g.message'])
      .where('g.buyer_token_hash = :hash', { hash: hashToken(rawToken) })
      .getOne();
    if (!gift) throw notFound();
    const order = await this.db.getRepository(Order).findOneBy({ id: gift.orderId });
    // Before the payment the link is not live yet (and never was emailed).
    if (!order || order.paymentStatus === PaymentStatus.Pending) throw notFound();
    if (
      order.paymentStatus === PaymentStatus.Expired ||
      order.paymentStatus === PaymentStatus.Failed
    ) {
      throw notFound();
    }
    return { gift, order };
  }
}

/** Unclaimed past the claim window reads as expired (no job needed to flip it). */
export function effectiveClaimStatus(
  gift: Pick<Gift, 'claimStatus' | 'claimExpiresAt'>,
  now: Date,
): GiftClaimStatus {
  if (
    gift.claimStatus === GiftClaimStatus.Unclaimed &&
    gift.claimExpiresAt &&
    gift.claimExpiresAt <= now
  ) {
    return GiftClaimStatus.Expired;
  }
  return gift.claimStatus;
}
