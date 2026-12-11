import { Check, Column, Entity, Index, JoinColumn, OneToMany, OneToOne } from 'typeorm';
import { BaseEntity } from '../../common/base.entity';
import { User } from '../users/entities/user.entity';
import type { Project } from '../projects/entities/project.entity';

export interface CreatorLink {
  label: string;
  url: string;
}

/**
 * Public creator profile. The slug is null until profile setup (C06), then
 * unique and lowercase. Private columns (user, media key, Stripe account) are
 * select: false and excluded in every CRUD controller.
 */
@Entity('creators')
@Check('CHK_creators_slug_format', `"slug" ~ '^[a-z][a-z0-9-]{1,28}[a-z0-9]$'`)
export class Creator extends BaseEntity {
  @Column({ type: 'uuid', select: false })
  userId!: string;

  @OneToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn()
  user?: User;

  @Index({ unique: true, where: '"slug" IS NOT NULL AND "deleted_at" IS NULL' })
  @Column({ type: 'varchar', length: 40, nullable: true })
  slug!: string | null;

  @Column({ length: 120 })
  displayName!: string;

  @Column({ type: 'text', nullable: true, select: false })
  avatarKey!: string | null;

  @Column({ type: 'text', nullable: true })
  bio!: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  links!: CreatorLink[];

  /** First profile save (C06): C-E04 welcome goes out once (GR-7). */
  @Column({ type: 'timestamptz', nullable: true })
  profileCompletedAt!: Date | null;

  /** One creator per Stripe account; account.updated looks creators up by it. */
  @Index('UQ_creators_stripe_account', { unique: true, where: '"stripe_account_id" IS NOT NULL' })
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  stripeAccountId!: string | null;

  @Column({ default: false })
  stripeReady!: boolean;

  /** Stripe requirements the creator must act on (currently or past due), for Studio (GR-8). */
  @Column({ type: 'jsonb', default: () => "'[]'", select: false })
  stripeRequirementsDue!: string[];

  /** Last C-E05 (Stripe action required) email, to send it at most once per 24 h. */
  @Column({ type: 'timestamptz', nullable: true, select: false })
  stripeRequirementsEmailedAt!: Date | null;

  @OneToMany('Project', 'creator')
  projects?: Project[];

  /** An admin restricted the account (GR-32): no sign-in, no publishing. */
  @Column({ type: 'timestamptz', nullable: true })
  restrictedAt!: Date | null;

  /** An admin paused automatic payouts for this creator (GR-40); earnings keep accruing. */
  @Column({ type: 'timestamptz', nullable: true, select: false })
  payoutsPausedAt!: Date | null;
}
