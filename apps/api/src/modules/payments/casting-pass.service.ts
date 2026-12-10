import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ActionTokenPurpose, RefundStatus } from '@guestrole/shared';
import sharp from 'sharp';
import { DataSource, In } from 'typeorm';
import { ActionTokensService } from '../auth/action-tokens.service';
import { Order } from '../orders/entities/order.entity';
import { Project } from '../projects/entities/project.entity';
import { Spot } from '../roles/entities/spot.entity';
import { StorageService } from '../storage/storage.service';
import { Refund } from './entities/refund.entity';
import { type CastingPassData, PASS_WIDTH, renderCastingPass } from './casting-pass.render';
import { orderRef, viewStatus } from './order-status.service';

const ARTWORK = { width: PASS_WIDTH - 144, height: 560 } as const;
/** Artwork bigger than this is not decoded for a pass (public images are capped far lower at upload). */
const ARTWORK_MAX_BYTES = 15 * 1024 * 1024;

/**
 * GR-37 casting pass: a PNG keepsake for a paid personal order, behind the order view token (F06 page and the
 * F01 "Download casting pass" link). Shows project, creator, role, spot number and the project artwork; never
 * the fan's photos, name or email. Gift orders have no pass: the buyer is not in the cast and the recipient
 * must not learn the role from it.
 */
@Injectable()
export class CastingPassService {
  private readonly logger = new Logger(CastingPassService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly tokens: ActionTokensService,
    private readonly storage: StorageService,
  ) {}

  async png(
    orderId: string,
    token: string | undefined,
  ): Promise<{ png: Buffer; orderRef: string }> {
    const live = await this.tokens.verify(ActionTokenPurpose.OrderView, token);
    // Same answer for a wrong token, another order's token and a missing order.
    if (!live || live.subjectId !== orderId) throw new NotFoundException('Order not found');
    const order = await this.db.getRepository(Order).findOneBy({ id: orderId });
    if (!order) throw new NotFoundException('Order not found');
    if (order.isGift) {
      throw new ConflictException({
        error: 'pass_not_available',
        reason: 'gift',
        message: 'Gift orders have no casting pass.',
      });
    }
    const refundOwed = await this.db.getRepository(Refund).existsBy({
      orderId: order.id,
      status: In([RefundStatus.Pending, RefundStatus.Requested]),
    });
    const status = viewStatus(order, refundOwed);
    if (status !== 'paid') {
      throw new ConflictException({
        error: 'pass_not_available',
        reason: status,
        message: 'The casting pass is available once the payment is confirmed.',
      });
    }
    const s = order.roleSnapshot;
    const spot = await this.db
      .getRepository(Spot)
      .findOne({ where: { id: order.spotId }, select: { id: true, spotNumber: true } });
    const data: CastingPassData = {
      project: s.projectTitle ?? '',
      creator: s.creatorDisplayName,
      role: s.name,
      spotNumber: spot?.spotNumber ?? null,
      orderRef: orderRef(order.id),
      artwork: await this.artwork(s.projectId),
    };
    return { png: await renderCastingPass(data), orderRef: data.orderRef };
  }

  /** The project artwork as a cropped PNG data URI, or null (none, missing, or not an image). */
  private async artwork(projectId: string): Promise<string | null> {
    const row = await this.db
      .getRepository(Project)
      .createQueryBuilder('p')
      .select('p.id')
      .addSelect('p.artworkKey')
      .where('p.id = :projectId', { projectId })
      .getOne();
    if (!row?.artworkKey) return null;
    try {
      const head = await this.storage.head('public', row.artworkKey);
      if (!head || head.sizeBytes > ARTWORK_MAX_BYTES) return null;
      const png = await sharp(await this.storage.read('public', row.artworkKey), {
        limitInputPixels: 40_000_000,
      })
        .rotate()
        .resize(ARTWORK.width, ARTWORK.height, { fit: 'cover' })
        .png()
        .toBuffer();
      return `data:image/png;base64,${png.toString('base64')}`;
    } catch (err) {
      // A broken image never blocks the pass: the brand block shows instead.
      this.logger.warn(`Pass artwork skipped for project ${projectId}: ${(err as Error).message}`);
      return null;
    }
  }
}
