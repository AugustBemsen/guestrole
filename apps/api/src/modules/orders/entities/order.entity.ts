import { DEFAULT_CURRENCY, PaymentStatus, PayoutStatus } from '@guestrole/shared';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Role } from '../../roles/entities/role.entity';
import { Spot } from '../../roles/entities/spot.entity';
import { Participant } from './participant.entity';

/** Immutable copy of the role as the buyer saw it at checkout. */
export interface RoleSnapshot {
  roleId: string;
  projectId: string;
  name: string;
  typeLabel: string | null;
  description: string | null;
  promisedAppearance: string | null;
  priceCents: number;
  currency: string;
  projectTitle: string | null;
  creatorDisplayName: string;
  releaseEstimate: string | null;
}

/**
 * A purchase of one spot. A partial unique index keeps a spot to at most one
 * live (pending or paid, not being refunded) order. Amounts are integer cents;
 * the server computes them, never the client.
 */
@Entity('orders')
@Index('UQ_orders_one_live_per_spot', ['spotId'], {
  unique: true,
  // A late payment flagged needs_refund never holds the spot (GR-15).
  where: `"payment_status" IN ('pending', 'paid') AND "needs_refund" = false`,
})
@Check(
  'CHK_orders_amounts',
  `"gross_cents" >= 0 AND "commission_cents" >= 0 AND "commission_cents" <= "gross_cents" AND "refunded_cents" >= 0 AND "refunded_cents" <= "gross_cents" AND ("stripe_fee_cents" IS NULL OR "stripe_fee_cents" >= 0)`,
)
export class Order extends CoreEntity {
  @Index()
  @Column({ type: 'uuid' })
  roleId!: string;

  @ManyToOne(() => Role, { onDelete: 'RESTRICT' })
  @JoinColumn()
  role?: Role;

  @Column({ type: 'uuid' })
  spotId!: string;

  @ManyToOne(() => Spot, { onDelete: 'RESTRICT' })
  @JoinColumn()
  spot?: Spot;

  /**
   * The draft this order was started from. Fulfilment links the cast record
   * through it, so a payment that lands after the fan moved on to a newer
   * order is still matched to them (GR-15).
   */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  participantId!: string | null;

  @ManyToOne(() => Participant, { onDelete: 'SET NULL' })
  @JoinColumn()
  participant?: Participant | null;

  @Column({ default: false })
  isGift!: boolean;

  @Column({ length: 120 })
  buyerName!: string;

  @Column({ length: 320, select: false })
  buyerEmail!: string;

  @Column({ type: 'jsonb' })
  roleSnapshot!: RoleSnapshot;

  @Index({ unique: true, where: '"stripe_checkout_session_id" IS NOT NULL' })
  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  stripeCheckoutSessionId!: string | null;

  /** Refund and dispute webhooks find the order by it (GR-15). */
  @Index('UQ_orders_payment_intent', {
    unique: true,
    where: '"stripe_payment_intent_id" IS NOT NULL',
  })
  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  stripePaymentIntentId!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  stripeChargeId!: string | null;

  @Column({ type: 'int' })
  grossCents!: number;

  @Column({ type: 'int' })
  commissionCents!: number;

  @Column({ type: 'int', nullable: true })
  stripeFeeCents!: number | null;

  @Column({ type: 'int', default: 0 })
  refundedCents!: number;

  @Column({ type: 'int', nullable: true })
  netCents!: number | null;

  @Column({ type: 'char', length: 3, default: DEFAULT_CURRENCY })
  currency!: string;

  @Index()
  @Column({
    type: 'enum',
    enum: Object.values(PaymentStatus),
    enumName: 'payment_status',
    default: PaymentStatus.Pending,
  })
  paymentStatus!: PaymentStatus;

  @Column({
    type: 'enum',
    enum: Object.values(PayoutStatus),
    enumName: 'payout_status',
    default: PayoutStatus.Pending,
  })
  payoutStatus!: PayoutStatus;

  /**
   * When the creator's earnings on this order become payable: release plus the review window (GR-25). The payout
   * eligibility job flips `payoutStatus` to eligible then. Transfers stay manual until the P0 decision.
   */
  @Index('IDX_orders_payout_due', {
    where: `"payout_status" = 'pending' AND "eligible_at" IS NOT NULL`,
  })
  @Column({ type: 'timestamptz', nullable: true })
  eligibleAt!: Date | null;

  /** The payout status the creator was last emailed about (C-E13, batched daily). */
  @Column({ type: 'varchar', length: 10, nullable: true })
  payoutNotifiedStatus!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reservationExpiresAt!: Date | null;

  /** Paid after its spot was gone (late payment): refund in full, never oversell. */
  @Column({ default: false })
  needsRefund!: boolean;
}
