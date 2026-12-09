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

  @Index({ unique: true, where: '"buyer_token_hash" IS NOT NULL' })
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  buyerTokenHash!: string | null;

  /** Bumped when an admin reissues the links (GR-32); part of the token derivation (gift-tokens.ts). */
  @Column({ type: 'int', default: 0 })
  tokenVersion!: number;

  /**
   * Client-generated UUID of the F05 gift form submission: a double submit or a return from Stripe reuses the
   * same order instead of reserving a second spot. Also the credential for cancelling that pending checkout.
   */
  @Index({ unique: true, where: '"checkout_key" IS NOT NULL' })
  @Column({ type: 'uuid', nullable: true, select: false })
  checkoutKey!: string | null;

  /** The buyer ticked the acknowledgment on F05 (recipient verifies, consents, uploads; role stays secret). */
  @Column({ type: 'timestamptz', nullable: true })
  acknowledgedAt!: Date | null;

  /** When the recipient verified their email and took the gift (GR-30). Single use: set once. */
  @Column({ type: 'timestamptz', nullable: true })
  claimedAt!: Date | null;

  /** Last G01 resend from the management page (one per GIFT_RESEND_WINDOW_SECONDS). */
  @Column({ type: 'timestamptz', nullable: true })
  lastResentAt!: Date | null;
}
