import { ReplacementRequestStatus } from '@guestrole/shared';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Participant } from '../../orders/entities/participant.entity';

/**
 * A creator asking a cast member to replace or add specific materials (GR-21).
 * At most one open request per cast member, enforced by a partial unique
 * index. The fan answers through their cast link (GR-53); the request has its
 * own expiry.
 */
@Entity('replacement_requests')
@Index('UQ_replacement_requests_one_open', ['participantId'], {
  unique: true,
  where: `"status" = 'open'`,
})
export class ReplacementRequest extends CoreEntity {
  @Index()
  @Column({ type: 'uuid' })
  participantId!: string;

  @ManyToOne(() => Participant, { onDelete: 'CASCADE' })
  @JoinColumn()
  participant?: Participant;

  /** The files that were current in the requested slots (a never-provided slot has none). */
  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  materialIds!: string[];

  /** The requested slots; only these can be uploaded through the request. */
  @Column({ type: 'varchar', length: 40, array: true, default: () => "'{}'" })
  slots!: string[];

  @Column({ type: 'uuid', nullable: true })
  requestedBy!: string | null;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({
    type: 'enum',
    enum: Object.values(ReplacementRequestStatus),
    enumName: 'replacement_request_status',
    default: ReplacementRequestStatus.Open,
  })
  status!: ReplacementRequestStatus;

  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  tokenHash!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  /** When the P02 reminder was sent. */
  @Column({ type: 'timestamptz', nullable: true })
  remindedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  fulfilledAt!: Date | null;
}
