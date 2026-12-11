import {
  ESTIMATE_REASON_MAX_LENGTH,
  PROJECT_DESCRIPTION_MAX_LENGTH,
  RELEASE_MESSAGE_MAX_LENGTH,
  RELEASE_URL_MAX_LENGTH,
  PROJECT_TITLE_MAX_LENGTH,
  PROJECT_TYPES,
} from '@guestrole/shared';
import { Transform, Type } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { StrictBoolean } from '../../common/strict-boolean';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ProjectDisclosuresDto {
  /** May the footage train a project-specific model? AI generation itself is always disclosed. */
  @StrictBoolean()
  @IsBoolean()
  modelTraining!: boolean;
}

/**
 * C08 project fields (GR-9). Every field is optional so the editor can
 * autosave whatever it has; `null` clears a field on a draft. Publish checks
 * that the required ones are set (GET /projects/:id/publish-check).
 */
export class ProjectFieldsDto {
  @IsOptional()
  @IsIn(PROJECT_TYPES)
  type?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(PROJECT_TITLE_MAX_LENGTH)
  title?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(PROJECT_DESCRIPTION_MAX_LENGTH)
  description?: string | null;

  /** Beta: refused while FEATURES.previewVideo is off. */
  @IsOptional()
  @Transform(trim)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(500)
  previewUrl?: string | null;

  /** ISO 8601 with an offset or `Z`; stored in UTC. */
  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/(Z|[+-]\d{2}:\d{2})$/, { message: 'closesAt needs a time zone offset or Z' })
  closesAt?: string | null;

  /** Month and year, `YYYY-MM`. */
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'releaseEstimate must be YYYY-MM' })
  releaseEstimate?: string | null;

  /** Why a live project's estimate moved; quoted in P07 to the cast (GR-27). Not stored on the project. */
  @IsOptional()
  @IsString()
  @MaxLength(ESTIMATE_REASON_MAX_LENGTH)
  estimateChangeReason?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => ProjectDisclosuresDto)
  disclosures?: ProjectDisclosuresDto;
}

/** CM05: the creator types the project title to confirm the cancel. */
export class CancelProjectDto {
  @IsString()
  @MaxLength(200)
  confirmTitle!: string;
}

/** CM04 release (GR-25). */
export class ReleaseProjectDto {
  /** https link to the finished video; any host, Studio warns outside RELEASE_URL_HOSTS. */
  @IsString()
  @MaxLength(RELEASE_URL_MAX_LENGTH)
  releaseUrl!: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(RELEASE_MESSAGE_MAX_LENGTH)
  message?: string | null;

  /** Q7 default: the creator confirms every paid cast member appears as promised. */
  @StrictBoolean()
  @IsBoolean()
  @Equals(true, { message: 'Confirm that every paid cast member appears as promised.' })
  confirmAppearances!: boolean;
}

/** CM06 (GR-36): move a live project's release estimate, with a note the cast reads in P07. */
export class ReleaseEstimateChangeDto {
  /** Month and year, `YYYY-MM`; must differ from the current estimate. */
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'releaseEstimate must be YYYY-MM' })
  releaseEstimate!: string;

  /** Required: why it moved. Quoted to the cast; must not name a mystery role. */
  @IsString()
  @MaxLength(ESTIMATE_REASON_MAX_LENGTH)
  note!: string;
}
