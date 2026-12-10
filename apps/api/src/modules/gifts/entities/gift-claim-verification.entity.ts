import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Gift } from './gift.entity';

/**
 * One "verify your email" step on a claim link (GR-30, G06). The 6-digit code and the email link are stored as
 * keyed hashes only. A newer verification for the same gift replaces older ones (they are consumed).
 */
@Entity('gift_claim_verifications')
@Index(['giftId', 'createdAt'])
export class GiftClaimVerification extends CoreEntity {
  @Column({ type: 'uuid' })
  giftId!: string;

  @ManyToOne(() => Gift, { onDelete: 'CASCADE' })
  @JoinColumn()
  gift?: Gift;

  @Column({ type: 'varchar', length: 120, select: false })
  name!: string;

  @Column({ type: 'varchar', length: 320, select: false })
  email!: string;

  @Column({ type: 'varchar', length: 64, select: false })
  codeHash!: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64, select: false })
  linkTokenHash!: string;

  /** Wrong codes so far; at GIFT_CLAIM_CODE_MAX_ATTEMPTS the code stops working. */
  @Column({ type: 'int', default: 0 })
  attempts!: number;

  @Column({ type: 'timestamptz' })
  expiresAt!: Date;

  /** Used to claim, replaced by a newer code, or locked after too many attempts. */
  @Column({ type: 'timestamptz', nullable: true })
  consumedAt!: Date | null;
}
