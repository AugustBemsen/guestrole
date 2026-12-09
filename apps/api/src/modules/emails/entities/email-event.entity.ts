import { EmailStatus } from '@guestrole/shared';
import { Column, Entity, Index } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';

/**
 * One transactional email. idempotency_key (for example order:{id}:F01) is
 * unique so webhook retries never send twice. The recipient is stored only as
 * a hash.
 */
@Entity('email_events')
export class EmailEvent extends CoreEntity {
  @Index({ unique: true })
  @Column({ length: 200 })
  idempotencyKey!: string;

  @Column({ length: 60 })
  template!: string;

  @Column({ length: 64 })
  recipientHash!: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  providerMessageId!: string | null;

  @Index()
  @Column({
    type: 'enum',
    enum: Object.values(EmailStatus),
    enumName: 'email_status',
    default: EmailStatus.Queued,
  })
  status!: EmailStatus;

  @Column({ type: 'int', default: 0 })
  attempts!: number;
}
