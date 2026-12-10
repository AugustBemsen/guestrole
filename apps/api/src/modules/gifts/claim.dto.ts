import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** F08 "Continue": who is claiming. The email gets G06. */
export class ClaimStartDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(320)
  email!: string;
}

/** The 6-digit code from G06, or `linkToken` (the `v` query value of its button). One of the two. */
export class ClaimVerifyDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/\s/g, '') : value,
  )
  @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code from the email.' })
  code?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{20,100}$/)
  linkToken?: string;
}
