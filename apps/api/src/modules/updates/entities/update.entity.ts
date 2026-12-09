import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Project } from '../../projects/entities/project.entity';

/** A production update a creator posts to the cast. */
@Entity('updates')
export class ProjectUpdate extends CoreEntity {
  @Index()
  @Column({ type: 'uuid' })
  projectId!: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn()
  project?: Project;

  @Column({ type: 'text' })
  body!: string;

  @Column({ type: 'text', nullable: true, select: false })
  mediaKey!: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  audience!: Record<string, unknown>;
}
