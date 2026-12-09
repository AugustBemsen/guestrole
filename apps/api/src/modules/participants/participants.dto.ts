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
  @IsBoolean()
  age18Plus!: boolean;

  @IsBoolean()
  likeness!: boolean;

  @IsBoolean()
  aiDisclosure!: boolean;

  @IsOptional()
  @IsBoolean()
  training?: boolean;

  @IsOptional()
  @IsBoolean()
  voice?: boolean;

  @IsBoolean()
  refundPolicy!: boolean;
}
