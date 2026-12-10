import { ARTWORK_MAX_BYTES, PUBLIC_IMAGE_MIMES } from '@guestrole/shared';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsString, Matches, Max, Min } from 'class-validator';

/** Signed upload for project or role artwork (JPEG, PNG or WebP, 10 MB max). */
export class ArtworkUploadDto {
  @IsIn(PUBLIC_IMAGE_MIMES)
  mime!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(ARTWORK_MAX_BYTES)
  sizeBytes!: number;
}

export class ArtworkConfirmDto {
  @IsString()
  @Matches(/^pa\/(projects|roles)\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/)
  key!: string;
}
