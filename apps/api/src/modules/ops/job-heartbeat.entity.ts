import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Last run of each scheduled job (GR-23), so a job that silently stops is noticed. */
@Entity('job_heartbeats')
export class JobHeartbeat {
  @PrimaryColumn({ type: 'varchar', length: 60 })
  job!: string;

  /** Start of the last run, finished or not. */
  @Column({ type: 'timestamptz' })
  lastRunAt!: Date;

  /** End of the last run that finished without throwing. */
  @Column({ type: 'timestamptz', nullable: true })
  lastOkAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  lastError!: string | null;
}
