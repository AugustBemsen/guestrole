import { ExportStatus } from '@guestrole/shared';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Creator } from '../../creators/creator.entity';
import { Project } from '../../projects/entities/project.entity';
import { Role } from '../../roles/entities/role.entity';

/**
 * A ZIP of the cast materials of a project, or of one role (GR-20). Built by
 * the export job into the private bucket under `exports/`; the creator gets a
 * 15-minute signed link while it is ready, and the file is deleted after 24
 * hours.
 */
@Entity('exports')
@Index('IDX_exports_due', ['createdAt'], { where: `"status" IN ('pending', 'building')` })
export class MaterialExport extends CoreEntity {
  @Index()
  @Column({ type: 'uuid' })
  projectId!: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn()
  project?: Project;

  /** Null for the whole project. */
  @Column({ type: 'uuid', nullable: true })
  roleId!: string | null;

  @ManyToOne(() => Role, { onDelete: 'CASCADE' })
  @JoinColumn()
  role?: Role | null;

  @Column({ type: 'uuid' })
  requestedBy!: string;

  @ManyToOne(() => Creator, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'requested_by' })
  requester?: Creator;

  @Index()
  @Column({
    type: 'enum',
    enum: Object.values(ExportStatus),
    enumName: 'export_status',
    default: ExportStatus.Pending,
  })
  status!: ExportStatus;

  @Column({ type: 'text', nullable: true, select: false })
  objectKey!: string | null;

  @Column({
    type: 'bigint',
    nullable: true,
    transformer: { to: (v) => v, from: (v) => (v === null ? null : Number(v)) },
  })
  sizeBytes!: number | null;

  @Column({ type: 'int', nullable: true })
  fileCount!: number | null;

  @Column({ type: 'int', default: 0 })
  attempts!: number;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  readyAt!: Date | null;

  /** When the file is deleted. */
  @Column({ type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  lastError!: string | null;
}
