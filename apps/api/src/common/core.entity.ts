import { CreateDateColumn, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * UUID primary key plus created_at / updated_at, for tables that are never
 * soft deleted (orders, ledgers, logs). Rows that can be removed by a user
 * extend BaseEntity, which adds deleted_at.
 */
export abstract class CoreEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
