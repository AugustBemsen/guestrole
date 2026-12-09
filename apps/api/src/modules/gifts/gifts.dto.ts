import { GIFT_MESSAGE_MAX_LENGTH } from '@guestrole/shared';
import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { StrictBoolean } from '../../common/strict-boolean';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
const emptyToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  return t === '' ? null : t;
};

/** F05 gift variant (GR-29). Price, spot and commission come from the server. */
export class GiftCheckoutDto {
  /** UUID the form generates once: a double submit or a return from Stripe reuses the same checkout. */
  @IsUUID()
  checkoutKey!: string;

  @IsUUID()
  roleId!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  buyerName!: string;

  @Transform(lower)
  @IsEmail()
  @MaxLength(320)
  buyerEmail!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  recipientName!: string;

  /** Optional (Q16 default: the buyer shares the claim link); only for gift reminders later. */
  @IsOptional()
  @Transform(({ value }) => {
    const v = emptyToNull({ value });
    return typeof v === 'string' ? v.toLowerCase() : v;
  })
  @IsEmail()
  @MaxLength(320)
  recipientEmail?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(GIFT_MESSAGE_MAX_LENGTH)
  message?: string | null;

  /** The recipient must verify their email, consent and upload their own photos; the role stays secret. */
  @StrictBoolean()
  @IsBoolean()
  @Equals(true, { message: 'Please confirm you understand how the gift works.' })
  acknowledged!: boolean;
}

export class GiftCheckoutCancelDto {
  @IsUUID()
  checkoutKey!: string;
}
