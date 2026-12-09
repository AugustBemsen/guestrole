import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { GiftCheckoutCancelDto, GiftCheckoutDto } from './gifts.dto';
import { GiftsService } from './gifts.service';

const ONE_HOUR = 3600_000;
const ONE_MINUTE = 60_000;

/**
 * Mystery gifts (GR-29). No accounts: the checkout key proves the F05 form
 * session, the management token proves the buyer. Rate limited per IP.
 */
@Controller('gifts')
@UseGuards(ThrottlerGuard)
export class GiftsController {
  constructor(private readonly gifts: GiftsService) {}

  /** F05 gift variant: reserve a spot and open Stripe Checkout. Same key again reuses the open session. */
  @Post('checkout')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: ONE_HOUR } })
  checkout(@Body() dto: GiftCheckoutDto) {
    return this.gifts.checkout(dto);
  }

  /** Back from Stripe with `?cancelled=1&k={checkoutKey}`. */
  @Post('checkout/cancel')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: ONE_HOUR } })
  cancel(@Body() dto: GiftCheckoutCancelDto) {
    return this.gifts.cancel(dto.checkoutKey);
  }

  /** F07 buyer management page. */
  @Get('manage/:token')
  @Throttle({ default: { limit: 60, ttl: ONE_MINUTE } })
  manage(@Param('token') token: string) {
    return this.gifts.manage(token);
  }

  /** F07 "Resend email": G01 again, at most once an hour. */
  @Post('manage/:token/resend')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: ONE_HOUR } })
  resend(@Param('token') token: string) {
    return this.gifts.resend(token);
  }
}
