import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CrudValidationGroups } from '@dataui/crud';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../common/base.entity';

const { CREATE, UPDATE } = CrudValidationGroups;

/**
 * Example filterable entity. The entity doubles as the create/update DTO:
 * validation groups make fields required on create and optional on update.
 */
@Entity('creators')
export class Creator extends BaseEntity {
  @ApiProperty({ example: 'Ada Lovelace', maxLength: 120 })
  @IsOptional({ groups: [UPDATE] })
  @IsNotEmpty({ groups: [CREATE] })
  @IsString({ always: true })
  @MaxLength(120, { always: true })
  @Column({ length: 120 })
  displayName!: string;

  @ApiProperty({ example: 'ada', description: 'Unique public handle (lowercase, digits, _ or -)' })
  @IsOptional({ groups: [UPDATE] })
  @IsNotEmpty({ groups: [CREATE] })
  @IsString({ always: true })
  @Matches(/^[a-z0-9_-]{2,40}$/, { always: true })
  @Index({ unique: true, where: '"deleted_at" IS NULL' })
  @Column({ length: 40 })
  handle!: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 500 })
  @IsOptional({ always: true })
  @IsString({ always: true })
  @MaxLength(500, { always: true })
  @Column({ type: 'text', nullable: true })
  bio?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional({ always: true })
  @IsBoolean({ always: true })
  @Column({ default: true })
  isActive?: boolean;
}
