import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ActionTokenPurpose, PaymentStatus, RefundStatus } from '@guestrole/shared';
import { DataSource, type EntityManager, In } from 'typeorm';
import { Creator } from '../creators/creator.entity';
import { rolePagePath } from '../creators/slug';
import { Project } from '../projects/entities/project.entity';
import { Spot } from '../roles/entities/spot.entity';
import { ActionTokensService } from '../auth/action-tokens.service';
import { Order } from '../orders/entities/order.entity';
import { Refund } from './entities/refund.entity';
import { EMAIL_CONFIG, type EmailConfig } from '../emails/email.config';
import { Gift } from '../gifts/entities/gift.entity';
import {
  claimPath,
  GIFT_TOKENS_CONFIG,
  type GiftTokensConfig,
  giftToken,
} from '../gifts/gift-tokens';

/** What F06 shows. */
export type OrderViewStatus = 'pending' | 'paid' | 'failed' | 'refunding' | 'refunded' | 'disputed';

export interface OrderStatusView {
  orderId: string;
  /** Short reference for support and emails. */
  orderRef: string;
  status: OrderViewStatus;
  role: string;
  project: string | null;
  creator: string;
  promisedAppearance: string | null;
  releaseEstimate: string | null;
  amountCents: number;
  currency: string;
  castingPath: string;
  /**
   * A mystery gift (GR-29): F06 shows the claim link to copy and share once the payment is confirmed. The
   * management link only goes out by email (G01, Q17 default).
   */
  /**
   * GR-37: the casting pass for a paid personal order, null otherwise (gifts never have one). `imagePath` is
   * the API path of the PNG; add the same order token as `?t=` (and `&download=1` to save it).
   */
  pass: { imagePath: string; spotNumber: number | null } | null;
  gift: {
    recipientName: string | null;
    claimUrl: string | null;
    claimExpiresAt: string | null;
  } | null;
}

export const orderRef = (orderId: string) => orderId.slice(0, 8).toUpperCase();

/** `refundOwed`: a refund is on its way for this order (project cancelled, GR-24). */
export function viewStatus(
  order: Pick<Order, 'paymentStatus' | 'needsRefund'>,
  refundOwed = false,
): OrderViewStatus {
  switch (order.paymentStatus) {
    case PaymentStatus.Pending:
      return 'pending';
    case PaymentStatus.Paid:
      return order.needsRefund || refundOwed ? 'refunding' : 'paid';
    case PaymentStatus.Refunded:
      return 'refunded';
    case PaymentStatus.Disputed:
      return 'disputed';
    default:
      return 'failed';
  }
}

/**
 * F06 order status (GR-15). Needs the order view token from the success URL
 * or the F01 email; the order ID alone is not enough. Anything else is a 404,
 * so the endpoint does not reveal which orders exist.
 */
@Injectable()
export class OrderStatusService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly tokens: ActionTokensService,
    @Inject(GIFT_TOKENS_CONFIG) private readonly giftTokens: GiftTokensConfig,
    @Inject(EMAIL_CONFIG) private readonly emailConfig: EmailConfig,
  ) {}

  async view(orderId: string, token: string | undefined): Promise<OrderStatusView> {
    const live = await this.tokens.verify(ActionTokenPurpose.OrderView, token);
    if (!live || live.subjectId !== orderId) throw new NotFoundException('Order not found');
    const order = await this.db.getRepository(Order).findOneBy({ id: orderId });
    if (!order) throw new NotFoundException('Order not found');
    const s = order.roleSnapshot;
    const status = viewStatus(
      order,
      await this.db.getRepository(Refund).existsBy({
        orderId: order.id,
        status: In([RefundStatus.Pending, RefundStatus.Requested]),
      }),
    );
    return {
      castingPath: await castingPath(this.db.manager, s.projectId, s.roleId),
      orderId: order.id,
      orderRef: orderRef(order.id),
      status,
      role: s.name,
      project: s.projectTitle,
      creator: s.creatorDisplayName,
      promisedAppearance: s.promisedAppearance,
      releaseEstimate: s.releaseEstimate,
      amountCents: order.grossCents,
      currency: order.currency,
      pass:
        !order.isGift && status === 'paid'
          ? {
              imagePath: `/orders/${order.id}/pass.png`,
              spotNumber:
                (
                  await this.db.getRepository(Spot).findOne({
                    where: { id: order.spotId },
                    select: { id: true, spotNumber: true },
                  })
                )?.spotNumber ?? null,
            }
          : null,
      gift: order.isGift ? await this.giftView(order.id, status) : null,
    };
  }

  private async giftView(
    orderId: string,
    status: OrderViewStatus,
  ): Promise<OrderStatusView['gift']> {
    const gift = await this.db
      .getRepository(Gift)
      .createQueryBuilder('g')
      .addSelect('g.recipientName')
      .where('g.orderId = :orderId', { orderId })
      .getOne();
    if (!gift) return null;
    const live =
      status === 'paid' &&
      gift.claimStatus === 'unclaimed' &&
      !!gift.claimExpiresAt &&
      gift.claimExpiresAt > new Date();
    return {
      recipientName: gift.recipientName,
      claimUrl: live
        ? `${this.emailConfig.webUrl}${claimPath(giftToken(this.giftTokens, 'claim', gift.id, gift.tokenVersion))}`
        : null,
      claimExpiresAt: gift.claimExpiresAt?.toISOString() ?? null,
    };
  }
}

/** Public role page (F03) of an order's role: `/{slug}/{projectShortId}/roles/{roleId}`. */
export async function castingPath(em: EntityManager, projectId: string, roleId: string) {
  const project = await em.findOne(Project, {
    where: { id: projectId },
    select: { id: true, creatorId: true, shortId: true },
  });
  const creator =
    project &&
    (await em.findOne(Creator, {
      where: { id: project.creatorId },
      select: { id: true, slug: true },
    }));
  // Never `//{projectId}/...`: browsers read that as a link to another host.
  if (!creator?.slug) return '/';
  return rolePagePath(creator.slug, project!.shortId, roleId);
}
