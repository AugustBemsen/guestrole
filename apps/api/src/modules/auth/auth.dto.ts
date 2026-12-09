import { PASSWORD_MIN_LENGTH } from '@guestrole/shared';
import { Transform } from 'class-transformer';
import { Equals, IsEmail, IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { StrictBoolean } from '../../common/strict-boolean';

const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class RegisterDto {
  @Transform(lower)
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(200)
  password!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  displayName!: string;

  /** Terms of Service (W05), current version. */
  @StrictBoolean()
  @Equals(true)
  acceptTerms!: boolean;

  /** Creator Guidelines (W08), current version. */
  @StrictBoolean()
  @Equals(true)
  acceptGuidelines!: boolean;
}

export class LoginDto {
  @Transform(lower)
  @IsEmail()
  email!: string;

  @IsString()
  @MaxLength(200)
  password!: string;
}

export class TokenDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  token!: string;
}

export class ForgotPasswordDto {
  @Transform(lower)
  @IsEmail()
  email!: string;
}

export class ResetPasswordDto extends TokenDto {
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(200)
  password!: string;
}

/** C11: a new login email, confirmed with the current password. */
export class ChangeEmailDto {
  @Transform(lower)
  @IsEmail()
  @MaxLength(320)
  newEmail!: string;

  @IsString()
  @MaxLength(200)
  password!: string;
}

export class ChangePasswordDto {
  @IsString()
  @MaxLength(200)
  currentPassword!: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(200)
  newPassword!: string;
}
