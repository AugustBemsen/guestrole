import { Transform, Type } from 'class-transformer';
import { IsEmail, IsInt, IsString, IsUUID, Matches, MaxLength, Min } from 'class-validator';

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
