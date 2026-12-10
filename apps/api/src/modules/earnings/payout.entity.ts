import { PayoutRecordStatus } from '@guestrole/shared';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../common/core.entity';
import { Creator } from '../creators/creator.entity';

/**
 * A payout to a creator, recorded by an admin (GR-26). Payouts are manual until
 * the P0 decision: the admin transfers on Stripe, then records it here with the
 * orders it covers. A paid record marks those orders `payout_status = paid`.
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

  /** The admin user who recorded it. */
  @Column({ type: 'uuid' })
  createdBy!: string;
}
