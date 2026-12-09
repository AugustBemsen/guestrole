import { ApiProperty } from '@nestjs/swagger';
import {
  CreateDateColumn,
  DeleteDateColumn,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Shared audit columns. Entities double as DTOs (see README), so read-only
 * fields carry `readOnly` for Swagger and no class-validator decorators: the
 * global ValidationPipe whitelist strips them from request bodies.
 */
export abstract class BaseEntity {
  @ApiProperty({ format: 'uuid', readOnly: true })
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @ApiProperty({ readOnly: true })
  @Index()
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @ApiProperty({ readOnly: true })
  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @ApiProperty({ readOnly: true, nullable: true, required: false })
  @Index()
  @DeleteDateColumn({ type: 'timestamptz', nullable: true })
  deletedAt?: Date | null;
}
