import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { AVATAR_MAX_BYTES, PUBLIC_IMAGE_MIMES } from '@guestrole/shared';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreatorLinkDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  label!: string;

  @Transform(trim)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(300)
  url!: string;
}

/** C06 profile setup and C11 settings (GR-7). */
export class UpdateProfileDto {
  /** Lowercased and trimmed; the rules are checked by the service (slugProblem). */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @MaxLength(40)
  slug!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  displayName!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(280)
  bio?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => CreatorLinkDto)
  links?: CreatorLinkDto[];
}

export class SlugQueryDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @MaxLength(40)
  slug!: string;
}

export class AvatarUploadDto {
  @IsIn(PUBLIC_IMAGE_MIMES)
  mime!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(AVATAR_MAX_BYTES)
  sizeBytes!: number;
}

export class AvatarConfirmDto {
  @IsString()
  @Matches(/^pa\/avatars\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/)
  key!: string;
}
