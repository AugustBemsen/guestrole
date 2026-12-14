import { PayoutRecordStatus } from '@guestrole/shared';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../common/core.entity';
import { Creator } from '../creators/creator.entity';

/**
 * A payout to a creator. The daily CreatorPayoutJob (GR-40) makes one per creator
 * and currency and transfers it on Stripe; an admin can still record one made by
 * hand (GR-26). A paid record marks its orders `payout_status = paid`; a failed
 * one leaves them `held` for an admin to retry.
 */
@Entity('payouts')
@Check('CHK_payouts_amount', `"amount_cents" > 0`)
export class Payout extends CoreEntity {
  @Index()
  @Column({ type: 'uuid' })
  creatorId!: string;

  @ManyToOne(() => Creator, { onDelete: 'RESTRICT' })
  @JoinColumn()
  creator?: Creator;

  @Index('UQ_payouts_stripe_transfer', { unique: true, where: '"stripe_transfer_id" IS NOT NULL' })
  @Column({ type: 'varchar', length: 255, nullable: true })
  stripeTransferId!: string | null;

  @Column({ type: 'int' })
  amountCents!: number;

  @Column({ type: 'char', length: 3 })
  currency!: string;

  @Column({ type: 'uuid', array: true })
  orderIds!: string[];

  @Column({
    type: 'enum',
    enum: Object.values(PayoutRecordStatus),
    enumName: 'payout_record_status',
    default: PayoutRecordStatus.Pending,
  })
  status!: PayoutRecordStatus;

  /** The admin user who recorded it; null when the payout job made it. */
  @Column({ type: 'uuid', nullable: true })
  createdBy!: string | null;

  /** Transfer attempts that ended in an error Stripe may not have seen (GR-40). */
  @Column({ type: 'int', default: 0 })
  attempts!: number;

  /** The last Stripe error, technical text only. */
  @Column({ type: 'text', nullable: true })
  lastError!: string | null;

  /** While set and in the future, one job runner is talking to Stripe about this payout. */
  @Column({ type: 'timestamptz', nullable: true })
  leasedUntil!: Date | null;
}
