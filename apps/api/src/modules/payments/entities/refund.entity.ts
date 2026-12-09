import { RefundReason, RefundStatus } from '@guestrole/shared';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Order } from '../../orders/entities/order.entity';

/**
 * A refund the platform owes a fan (GR-24). Created in the same transaction as
 * its cause (project cancelled, late payment) and sent to Stripe by the refund
 * job after commit with idempotency key `refund:{orderId}`, so a retry or a
 * second worker never refunds twice. Status follows verified Stripe events.
 */
@Entity('refunds')
@Check('CHK_refunds_amount', `"amount_cents" > 0 AND "target_refunded_cents" >= "amount_cents"`)
@Index('IDX_refunds_due', ['nextAttemptAt'], { where: `"status" = 'pending'` })
export class Refund extends CoreEntity {
  /** One refund per order: always the whole remaining amount. */
  @Index('UQ_refunds_order', { unique: true })
  @Column({ type: 'uuid' })
  orderId!: string;

  @ManyToOne(() => Order, { onDelete: 'RESTRICT' })
  @JoinColumn()
  order?: Order;

  @Column({ type: 'int' })
  amountCents!: number;

  @Column({ type: 'char', length: 3 })
  currency!: string;

  /**
   * The order's total refunded once this refund lands (what was already refunded plus `amountCents`). Stripe's
   * charge.refunded carries the charge's cumulative `amount_refunded`; reaching this confirms the refund.
   */
  @Column({ type: 'int' })
  targetRefundedCents!: number;

  @Column({ type: 'enum', enum: Object.values(RefundReason), enumName: 'refund_reason' })
  reason!: RefundReason;

  @Index()
  @Column({
    type: 'enum',
    enum: Object.values(RefundStatus),
    enumName: 'refund_status',
    default: RefundStatus.Pending,
  })
  status!: RefundStatus;

  @Index('UQ_refunds_stripe_refund', { unique: true, where: '"stripe_refund_id" IS NOT NULL' })
  @Column({ type: 'varchar', length: 255, nullable: true })
  stripeRefundId!: string | null;

  @Column({ type: 'int', default: 0 })
  attempts!: number;

  /** When the job may try (again). Claiming a row pushes it forward, a lease against a second worker. */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  nextAttemptAt!: Date;

  /** Stripe's error message of the last failed attempt (no personal data). */
  @Column({ type: 'varchar', length: 500, nullable: true })
  lastError!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  requestedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  succeededAt!: Date | null;
}
