import {
  MAX_ROLE_EXTRA_SLOTS,
  MAX_ROLE_PRICE_CENTS,
  MAX_ROLE_SPOTS,
  MIN_ROLE_PRICE_CENTS,
  RECIPIENT_DISCLOSURE_MAX_LENGTH,
  VOICE_MAX_SECONDS_LIMIT,
  VOICE_PROMPT_MAX_LENGTH,
} from '@guestrole/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { StrictBoolean } from '../../common/strict-boolean';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * A creator-defined material slot (GR-9): a label, required or optional. The
 * selfie and standard angles always exist and are not listed here. `slot` is
 * the stable key; leave it out on a new slot and the server makes one.
 */
export class RoleExtraSlotDto {
  @IsOptional()
  @Matches(/^[a-z0-9_]{1,40}$/)
  slot?: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  label!: string;

  /** `voice` only while the voiceRequirements beta feature is on (GR-38). */
  @IsIn(['photo', 'voice'])
  kind!: 'photo' | 'voice';

  @StrictBoolean()
  @IsBoolean()
  required!: boolean;

  /** Voice only: what the fan should say (GR-38). Empty means none. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(VOICE_PROMPT_MAX_LENGTH)
  prompt?: string | null;

  /** Voice only: longest recording accepted, whole seconds (default 60). */
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(VOICE_MAX_SECONDS_LIMIT)
  maxSeconds?: number;
}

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

  /**
   * What a mystery gift recipient may know before the video (Q19 default): short and consent safe, no role
   * name. Null shows the recipient no role details.
   */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const t = value.trim();
    return t === '' ? null : t;
  })
  @IsString()
  @MaxLength(RECIPIENT_DISCLOSURE_MAX_LENGTH)
  recipientDisclosure?: string | null;

  @IsOptional()
  @IsInt()
  @Min(MIN_ROLE_PRICE_CENTS)
  @Max(MAX_ROLE_PRICE_CENTS)
  priceCents?: number;

  /** Draft or unsold roles only; a live role grows with POST /roles/:id/spots. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_ROLE_SPOTS)
  totalSpots?: number;

  /** Replaces the role's extra slots (photo requirements beyond the standard ones). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ROLE_EXTRA_SLOTS)
  @ValidateNested({ each: true })
  @Type(() => RoleExtraSlotDto)
  extras?: RoleExtraSlotDto[];
}

export class CreateRoleDto extends UpdateRoleDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  declare name: string;

  @IsInt()
  @Min(MIN_ROLE_PRICE_CENTS)
  @Max(MAX_ROLE_PRICE_CENTS)
  declare priceCents: number;

  @IsInt()
  @Min(1)
  @Max(MAX_ROLE_SPOTS)
  declare totalSpots: number;
}

export class AddSpotsDto {
  @IsInt()
  @Min(1)
  @Max(100)
  count!: number;
}
