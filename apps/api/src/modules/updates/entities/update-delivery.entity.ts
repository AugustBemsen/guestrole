import { UpdateDeliveryStatus } from '@guestrole/shared';
import { Column, Entity, Index, JoinColumn, ManyToOne, Unique } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Participant } from '../../orders/entities/participant.entity';
import { EmailEvent } from '../../emails/entities/email-event.entity';
import { ProjectUpdate } from './update.entity';

/** One update sent to one participant: P05 or P06 with key `update:{updateId}:{participantId}`. */
@Entity('update_deliveries')
@Unique('UQ_update_deliveries_update_participant', ['updateId', 'participantId'])
@Index('IDX_update_deliveries_due', ['nextAttemptAt'], { where: `"status" = 'pending'` })
export class UpdateDelivery extends CoreEntity {
  @Column({ type: 'uuid' })
  updateId!: string;

  @ManyToOne(() => ProjectUpdate, { onDelete: 'CASCADE' })
  @JoinColumn()
  update?: ProjectUpdate;

  @Index()
  @Column({ type: 'uuid' })
  participantId!: string;

  @ManyToOne(() => Participant, { onDelete: 'CASCADE' })
  @JoinColumn()
  participant?: Participant;

  @Column({ type: 'uuid', nullable: true })
  emailEventId!: string | null;

  @ManyToOne(() => EmailEvent, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn()
  emailEvent?: EmailEvent | null;

  @Column({
    type: 'enum',
    enum: Object.values(UpdateDeliveryStatus),
    enumName: 'update_delivery_status',
    default: UpdateDeliveryStatus.Pending,
  })
  status!: UpdateDeliveryStatus;

  @Column({ type: 'int', default: 0 })
  attempts!: number;

  /** When the job may try (again); claiming pushes it forward as a lease. */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  nextAttemptAt!: Date;

  @Column({ type: 'varchar', length: 500, nullable: true })
  lastError!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  sentAt!: Date | null;
}
