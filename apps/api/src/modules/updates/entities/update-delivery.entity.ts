import { Column, Entity, JoinColumn, ManyToOne, Unique } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Participant } from '../../orders/entities/participant.entity';
import { EmailEvent } from '../../emails/entities/email-event.entity';
import { ProjectUpdate } from './update.entity';

/** One update sent to one participant. */
@Entity('update_deliveries')
@Unique('UQ_update_deliveries_update_participant', ['updateId', 'participantId'])
export class UpdateDelivery extends CoreEntity {
  @Column({ type: 'uuid' })
  updateId!: string;

  @ManyToOne(() => ProjectUpdate, { onDelete: 'CASCADE' })
  @JoinColumn()
  update?: ProjectUpdate;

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

  @Column({ length: 20, default: 'pending' })
  status!: string;
}
