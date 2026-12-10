import { MIN_ROLE_PRICE_CENTS } from '@guestrole/shared';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Role fields a creator sets (C08). Price is integer cents; currency comes from the default. */
export class UpdateRoleDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  typeLabel?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  promisedAppearance?: string | null;

  @IsOptional()
  @IsInt()
  @Min(MIN_ROLE_PRICE_CENTS)
  @Max(100_000_00)
  priceCents?: number;

  /** Draft or unsold roles only; a live role grows with POST /roles/:id/spots. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  totalSpots?: number;
}

export class CreateRoleDto extends UpdateRoleDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  declare name: string;

  @IsInt()
  @Min(MIN_ROLE_PRICE_CENTS)
  @Max(100_000_00)
  declare priceCents: number;

  @IsInt()
  @Min(1)
  @Max(100)
  declare totalSpots: number;
}

export class AddSpotsDto {
  @IsInt()
  @Min(1)
  @Max(100)
  count!: number;
}
