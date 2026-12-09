import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ActionTokenPurpose, PaymentStatus, RefundStatus } from '@guestrole/shared';
import { DataSource, type EntityManager, In } from 'typeorm';
import { Creator } from '../creators/creator.entity';
import { rolePagePath } from '../creators/slug';
import { Project } from '../projects/entities/project.entity';
import { ActionTokensService } from '../auth/action-tokens.service';
import { Order } from '../orders/entities/order.entity';
import { Refund } from './entities/refund.entity';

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
  ) {}

  async view(orderId: string, token: string | undefined): Promise<OrderStatusView> {
    const live = await this.tokens.verify(ActionTokenPurpose.OrderView, token);
    if (!live || live.subjectId !== orderId) throw new NotFoundException('Order not found');
    const order = await this.db.getRepository(Order).findOneBy({ id: orderId });
    if (!order) throw new NotFoundException('Order not found');
    const s = order.roleSnapshot;
    return {
      castingPath: await castingPath(this.db.manager, s.projectId, s.roleId),
      orderId: order.id,
      orderRef: orderRef(order.id),
      status: viewStatus(
        order,
        await this.db.getRepository(Refund).existsBy({
          orderId: order.id,
          status: In([RefundStatus.Pending, RefundStatus.Requested]),
        }),
      ),
      role: s.name,
      project: s.projectTitle,
      creator: s.creatorDisplayName,
      promisedAppearance: s.promisedAppearance,
      releaseEstimate: s.releaseEstimate,
      amountCents: order.grossCents,
      currency: order.currency,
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
