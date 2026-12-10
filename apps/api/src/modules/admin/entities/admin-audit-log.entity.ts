import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Append-only log of admin actions. No updated_at: rows never change. */
@Entity('admin_audit_log')
@Index('IDX_admin_audit_log_target', ['targetType', 'targetId'])
@Index('IDX_admin_audit_log_admin', ['adminUserId', 'createdAt'])
export class AdminAuditLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  adminUserId!: string;

  @Column({ length: 60 })
  action!: string;

  @Column({ length: 40 })
  targetType!: string;

  @Column({ type: 'uuid' })
  targetId!: string;

  /** Why the admin did it; required for every action, null for logged views. */
  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  details!: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
