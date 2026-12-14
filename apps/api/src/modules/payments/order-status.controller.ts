import { Throttle } from '@nestjs/throttler';
import { Controller, Get, Headers, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CastingPassService } from './casting-pass.service';
import { OrderStatusService } from './order-status.service';

/** F06 polls this every 2 seconds for up to a minute after Stripe redirects back. */
@Controller('orders')
export class OrderStatusController {
  constructor(
    private readonly orders: OrderStatusService,
    private readonly passes: CastingPassService,
  ) {}

  @Get(':id/status')
  status(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('t') queryToken: string | undefined,
    @Headers('x-order-token') headerToken: string | undefined,
  ) {
    return this.orders.view(id, headerToken ?? queryToken);
  }

  /**
   * GR-37 casting pass PNG. The token may come in the query because an <img> or a download link cannot send
   * headers. `?download=1` asks the browser to save it. Rendering costs CPU: 20 a minute per IP.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get(':id/pass.png')
  async pass(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('t') queryToken: string | undefined,
    @Query('download') download: string | undefined,
    @Headers('x-order-token') headerToken: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { png, orderRef } = await this.passes.png(id, headerToken ?? queryToken);
    res.setHeader('Content-Type', 'image/png');
    // The URL carries a token: never in a shared cache, and never sent on as a referrer.
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Disposition',
      `${download === '1' ? 'attachment' : 'inline'}; filename="casting-pass-${orderRef}.png"`,
    );
    res.send(png);
  }
}
