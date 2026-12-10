import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/** One rate-limit counter (GR-34), written only by PostgresThrottlerStorage. */
@Entity('rate_limits')
@Index('IDX_rate_limits_expires_at', ['expiresAt'])
export class RateLimit {
  /** Throttler key: a hash of the route, throttler name and client IP (or IP and email for login). */
  @PrimaryColumn({ type: 'text' })
  key!: string;

  @Column({ type: 'int' })
  hits!: number;

  @Column({ type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  blockedUntil!: Date | null;
}
