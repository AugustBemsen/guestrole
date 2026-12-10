import { DEFAULT_CURRENCY, type MaterialSlot } from '@guestrole/shared';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from 'typeorm';
import { BaseEntity } from '../../../common/base.entity';
import { Project } from '../../projects/entities/project.entity';
import type { Spot } from './spot.entity';

/**
 * A purchasable part in a project. Money is integer cents plus a currency.
 * A role becomes locked on its first paid order (GR-15); a locked role's
 * description, requirements, price and spots cannot change.
 */
@Entity('roles')
@Check('CHK_roles_price_min', '"price_cents" >= 500')
@Check('CHK_roles_total_spots_min', '"total_spots" >= 1')
@Check('CHK_roles_price_max', '"price_cents" <= 1000000')
@Check('CHK_roles_total_spots_max', '"total_spots" <= 500')
export class Role extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  projectId!: string;

  @ManyToOne(() => Project, (project) => project.roles, { onDelete: 'CASCADE' })
  @JoinColumn()
  project?: Project;

  @Column({ length: 120 })
  name!: string;

  @Column({ type: 'varchar', length: 60, nullable: true })
  typeLabel!: string | null;

  @Column({ type: 'text', nullable: true, select: false })
  artworkKey!: string | null;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'text', nullable: true })
  promisedAppearance!: string | null;

  /**
   * What a mystery gift recipient may know about this role before the video (Q19 default: the creator writes a
   * short, consent-safe summary per role). Null: the recipient sees no role details at all (GR-30, GR-31).
   */
  @Column({ type: 'text', nullable: true })
  recipientDisclosure!: string | null;

  @Column({ type: 'int' })
  priceCents!: number;

  @Column({ type: 'char', length: 3, default: DEFAULT_CURRENCY })
  currency!: string;

  @Column({ type: 'int' })
  totalSpots!: number;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  photoRequirements!: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  voiceRequirements!: Record<string, unknown>;

  /** Creator-defined material slots after the standard ones (GR-9); read through slotsForRole. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  extras!: MaterialSlot[];

  @Column({ type: 'varchar', length: 20, nullable: true })
  consentVersion!: string | null;

  @Column({ default: false })
  locked!: boolean;

  @OneToMany('Spot', 'role')
  spots?: Spot[];
}
