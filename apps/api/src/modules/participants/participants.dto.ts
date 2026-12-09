import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { StrictBoolean } from '../../common/strict-boolean';

export class CreateParticipantDto {
  @IsUUID()
  roleId!: string;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(320)
  email!: string;
}

/** Each box is a separate, unticked checkbox on F04; the server checks which are required. */
export class ConsentDto {
  @StrictBoolean()
  @IsBoolean()
  age18Plus!: boolean;

  @StrictBoolean()
  @IsBoolean()
  likeness!: boolean;

  @StrictBoolean()
  @IsBoolean()
  aiDisclosure!: boolean;

  @IsOptional()
  @StrictBoolean()
  @IsBoolean()
  training?: boolean;

  @IsOptional()
  @StrictBoolean()
  @IsBoolean()
  voice?: boolean;

  /** Required for a fan who pays; a gift recipient (GR-30) leaves it out. The server decides which. */
  @IsOptional()
  @StrictBoolean()
  @IsBoolean()
  refundPolicy?: boolean;
}
