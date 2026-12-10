import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * Every Stripe webhook event we accepted. The Stripe event ID is the primary
 * key, so inserting it first makes processing idempotent (GR-15).
 */
@Entity('stripe_events')
export class StripeEvent {
  @PrimaryColumn({ length: 255 })
  id!: string;

  @Column({ length: 100 })
  type!: string;

  @Column({ type: 'timestamptz', nullable: true })
  processedAt!: Date | null;

  @Column({ type: 'jsonb', select: false })
  payload!: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
