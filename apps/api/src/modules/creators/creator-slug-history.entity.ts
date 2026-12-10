import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../common/core.entity';
import { Creator } from './creator.entity';

/**
 * Slugs a creator used before (GR-7). Links already shared keep working: the
 * public profile redirects an old slug to the current one, and no other
 * creator can take it.
 */
@Entity('creator_slug_history')
export class CreatorSlugHistory extends CoreEntity {
  @Index({ unique: true })
  @Column({ length: 40 })
  oldSlug!: string;

  @Index()
  @Column({ type: 'uuid' })
  creatorId!: string;

  @ManyToOne(() => Creator, { onDelete: 'CASCADE' })
  @JoinColumn()
  creator?: Creator;
}
