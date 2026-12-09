import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { CreatorAuthGuard, CurrentUser } from '../auth/auth.guard';
import type { SessionUser } from '../auth/auth.service';
import { EarningsService } from './earnings.service';

export class EarningsOrdersQuery {
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

/** C10 Earnings (GR-26). The signed-in creator's own ledger only. */
@Controller('creators/me/earnings')
@UseGuards(CreatorAuthGuard)
export class EarningsController {
  constructor(private readonly earnings: EarningsService) {}

  /** Totals per currency, per project, and recorded payouts. */
  @Get()
  summary(@CurrentUser() user: SessionUser) {
    return this.earnings.summary(user.creator.id);
  }

  /** Per-order table, newest first: date, role and spot, gross, fee, net, status. No fan names or emails. */
  @Get('orders')
  orders(@CurrentUser() user: SessionUser, @Query() query: EarningsOrdersQuery) {
    return this.earnings.orders(user.creator.id, query);
  }
}
