import { ProjectStatus } from '@guestrole/shared';
import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from 'typeorm';
import { BaseEntity } from '../../../common/base.entity';
import { Creator } from '../../creators/creator.entity';
import type { Role } from '../../roles/entities/role.entity';

export interface ProjectDisclosures {
  aiGeneration?: boolean;
  modelTraining?: boolean;
}

/**
 * A casting call. Status changes only through the lifecycle service (GR-5).
 * The migration adds a partial unique index so a creator has at most one
 * active (draft, casting_open, in_production) project.
 */
@Entity('projects')
@Index('UQ_projects_one_active_per_creator', ['creatorId'], {
  unique: true,
  where: `"status" IN ('draft', 'casting_open', 'in_production') AND "deleted_at" IS NULL`,
})
export class Project extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  creatorId!: string;

  @ManyToOne(() => Creator, (creator) => creator.projects, { onDelete: 'RESTRICT' })
  @JoinColumn()
  creator?: Creator;

  @Column({ type: 'varchar', length: 40, nullable: true })
  type!: string | null;

  @Column({ type: 'varchar', length: 140, nullable: true })
  title!: string | null;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'text', nullable: true, select: false })
  artworkKey!: string | null;

  @Column({ type: 'text', nullable: true })
  previewUrl!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  closesAt!: Date | null;

  @Column({ type: 'date', nullable: true })
  releaseEstimateOriginal!: string | null;

  @Column({ type: 'date', nullable: true })
  releaseEstimateCurrent!: string | null;

  @Index()
  @Column({
    type: 'enum',
    enum: Object.values(ProjectStatus),
    enumName: 'project_status',
    default: ProjectStatus.Draft,
  })
  status!: ProjectStatus;

  @Column({ type: 'text', nullable: true })
  releaseUrl!: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  disclosures!: ProjectDisclosures;

  @Column({ type: 'timestamptz', nullable: true })
  publishedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  releasedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;

  @OneToMany('Role', 'project')
  roles?: Role[];
}
