import { UpdateStatus } from '@guestrole/shared';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Project } from '../../projects/entities/project.entity';

/** Who an update goes to: the whole cast, or chosen roles (all their spots, or some spot numbers). */
export type UpdateAudience =
  { type: 'all' } | { type: 'selected'; roles: { roleId: string; spots: number[] | null }[] };

/**
 * A private update a creator sends to the cast (GR-22). Recipients are fixed
 * when it starts sending (one `update_deliveries` row each); the delivery job
 * emails them in batches. Never public, never shows fan names or emails.
 */
@Entity('updates')
@Index('UQ_updates_project_idempotency', ['projectId', 'idempotencyKey'], { unique: true })
@Check('CHK_updates_media', `("media_key" IS NULL) = ("media_kind" IS NULL)`)
export class ProjectUpdate extends CoreEntity {
  @Index()
  @Column({ type: 'uuid' })
  projectId!: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn()
  project?: Project;

  /** Client-generated per send click, so a double click creates one update. */
  @Column({ type: 'uuid' })
  idempotencyKey!: string;

  @Column({ type: 'text' })
  body!: string;

  /** Private-media object key; server side only. */
  @Column({ type: 'text', nullable: true, select: false })
  mediaKey!: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  mediaKind!: 'image' | 'clip' | null;

  @Column({ type: 'varchar', length: 60, nullable: true })
  mediaMime!: string | null;

  @Column({ type: 'bigint', nullable: true })
  mediaSizeBytes!: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  audience!: UpdateAudience;

  /** The creator confirmed the message and media don't reveal a mystery recipient's role. */
  @Column({ type: 'boolean', default: false })
  mysteryConfirmed!: boolean;

  @Column({
    type: 'enum',
    enum: Object.values(UpdateStatus),
    enumName: 'update_status',
    default: UpdateStatus.Sending,
  })
  status!: UpdateStatus;

  /** When sending started (recipients fixed). */
  @Column({ type: 'timestamptz', nullable: true })
  sentAt!: Date | null;

  @Column({ type: 'int', default: 0 })
  recipientCount!: number;
}
