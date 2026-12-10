import { GiftClaimStatus } from '@guestrole/shared';
import { Column, Entity, Index, JoinColumn, OneToOne } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Order } from '../../orders/entities/order.entity';

/** Gift details for an order with is_gift = true. Tokens are stored as SHA-256 hashes. */
@Entity('gifts')
export class Gift extends CoreEntity {
  @Column({ type: 'uuid' })
  orderId!: string;

  @OneToOne(() => Order, { onDelete: 'CASCADE' })
  @JoinColumn()
  order?: Order;

  @Index({ unique: true, where: '"claim_token_hash" IS NOT NULL' })
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  claimTokenHash!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  claimExpiresAt!: Date | null;

  @Column({ type: 'varchar', length: 320, nullable: true, select: false })
  recipientEmail!: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true, select: false })
  recipientName!: string | null;

  @Column({ type: 'text', nullable: true, select: false })
  message!: string | null;

  @Column({
    type: 'enum',
    enum: Object.values(GiftClaimStatus),
    enumName: 'gift_claim_status',
    default: GiftClaimStatus.Unclaimed,
  })
  claimStatus!: GiftClaimStatus;

  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  buyerTokenHash!: string | null;
}
