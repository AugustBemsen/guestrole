import { ReplacementRequestStatus } from '@guestrole/shared';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Participant } from '../../orders/entities/participant.entity';

/** A creator asking a participant to replace some materials. */
@Entity('replacement_requests')
export class ReplacementRequest extends CoreEntity {
  @Index()
  @Column({ type: 'uuid' })
  participantId!: string;

  @ManyToOne(() => Participant, { onDelete: 'CASCADE' })
  @JoinColumn()
  participant?: Participant;

  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  materialIds!: string[];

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
}
