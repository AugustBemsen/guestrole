import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Project } from './project.entity';

/**
 * Every move of a live project's release estimate (GR-36, CM06). Append only: a row is never edited. The
 * project keeps `release_estimate_original` (what fans bought into, for refund eligibility) untouched;
 * `release_estimate_current` is the latest row's `to_month`. The id keys the P07 emails, so moving the
 * estimate back to an earlier month tells the cast again.
 */
@Entity('release_estimate_changes')
@Index('IDX_release_estimate_changes_project', ['projectId', 'createdAt'])
@Check('CHK_release_estimate_changes_note', `char_length("note") BETWEEN 1 AND 500`)
@Check('CHK_release_estimate_changes_moved', `"from_month" IS DISTINCT FROM "to_month"`)
export class ReleaseEstimateChange {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  projectId!: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn()
  project?: Project;

  /** First day of the month, like the project columns. Null only if the project had no estimate. */
  @Column({ type: 'date', nullable: true })
  fromMonth!: string | null;

  @Column({ type: 'date' })
  toMonth!: string;

  /** The note to the cast, shown in P07. Required (GR-36). */
  @Column({ type: 'text' })
  note!: string;

  /**
   * clock_timestamp(), not now(): changes are serialised on the project row, and the insert time (not the
   * transaction start) is what orders them when several requests race.
   */
  @CreateDateColumn({ type: 'timestamptz', default: () => 'clock_timestamp()' })
  createdAt!: Date;
}
