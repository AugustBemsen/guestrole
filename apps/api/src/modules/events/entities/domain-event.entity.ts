import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Transactional outbox. A state change inserts its event in the same
 * transaction, and consumers (emails GR-16, GR-27) pick unprocessed rows up
 * after commit, so side effects never run for a rolled-back change.
 * Payloads hold IDs only, never personal data.
 */
@Entity('domain_events')
@Index('IDX_domain_events_unprocessed', ['createdAt'], { where: '"processed_at" IS NULL' })
@Index('IDX_domain_events_aggregate', ['aggregateType', 'aggregateId'])
export class DomainEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ length: 80 })
  type!: string;

  @Column({ length: 40 })
  aggregateType!: string;

  @Column({ type: 'uuid' })
  aggregateId!: string;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  payload!: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  processedAt!: Date | null;

  /** Failed consumer attempts; an admin alert goes out at OUTBOX_ALERT_ATTEMPTS (GR-27). */
  @Column({ type: 'int', default: 0 })
  attempts!: number;

  /** Last consumer error (technical message, no personal data). */
  @Column({ type: 'text', nullable: true })
  lastError!: string | null;
}
