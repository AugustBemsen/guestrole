import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export class CastUploadDto {
  /** Material slot of the role, for example `photo_selfie` or `photo_left`. */
  @IsString()
  @Matches(/^[a-z0-9_]{1,40}$/)
  slot!: string;

  @IsString()
  mime!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  sizeBytes!: number;

  /** Set in the replacement variant (GR-21): the upload must be one of the request's slots. */
  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class CastConfirmDto {
  @IsUUID()
  materialId!: string;
}

export class ResendLinkDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(320)
  email!: string;
}
