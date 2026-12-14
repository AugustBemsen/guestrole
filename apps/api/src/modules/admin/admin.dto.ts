import { ADMIN_REASON_MIN_LENGTH } from '@guestrole/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { StrictBoolean } from '../../common/strict-boolean';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class AdminLoginDto {
  @Transform(lower)
  @IsEmail()
  email!: string;

  @IsString()
  @MaxLength(200)
  password!: string;
}

/** Every admin action carries a reason, kept in the audit log. */
export class AdminReasonDto {
  @Transform(trim)
  @IsString()
  @MinLength(ADMIN_REASON_MIN_LENGTH)
  @MaxLength(1000)
  reason!: string;
}

export class AdminSearchQuery {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(320)
  q!: string;
}

export class AdminAuditQuery {
  @IsOptional()
  @IsUUID()
  adminUserId?: string;

  @IsOptional()
  @IsIn(['creator', 'project', 'order', 'participant', 'admin', 'search'])
  targetType?: string;

  @IsOptional()
  @IsUUID()
  targetId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  action?: string;

  @IsOptional()
  @IsISO8601()
  before?: string;
}

export class AdminResendDto extends AdminReasonDto {
  @IsIn(['cast_link', 'gift_links'])
  kind!: 'cast_link' | 'gift_links';
}

export class AdminReissueDto extends AdminReasonDto {
  @IsIn(['cast', 'gift'])
  link!: 'cast' | 'gift';
}

export class AdminRevokeDto extends AdminReasonDto {
  @IsIn(['cast', 'gift_claim'])
  link!: 'cast' | 'gift_claim';
}

export class AdminRefundDto extends AdminReasonDto {
  /** Leave out for a full refund (what is left of the order). Minor units of the order's currency. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountCents?: number;
}

const STRIPE_TRANSFER = /^tr_[A-Za-z0-9]+$/;

export class AdminRecordPayoutDto extends AdminReasonDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  orderIds!: string[];

  @IsOptional()
  @Matches(STRIPE_TRANSFER)
  stripeTransferId?: string;
}

export class AdminPayoutHoldDto extends AdminReasonDto {
  /** true holds the order's earnings out of payouts; false releases the hold. */
  @StrictBoolean()
  @IsBoolean()
  held!: boolean;
}

export class AdminMarkPaidDto extends AdminReasonDto {
  @IsOptional()
  @Matches(STRIPE_TRANSFER)
  stripeTransferId?: string;
}
