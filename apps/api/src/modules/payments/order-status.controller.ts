import { Controller, Get, Headers, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { OrderStatusService } from './order-status.service';

/** F06 polls this every 2 seconds for up to a minute after Stripe redirects back. */
@Controller('orders')
export class OrderStatusController {
  constructor(private readonly orders: OrderStatusService) {}

  @Get(':id/status')
  status(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('t') queryToken: string | undefined,
    @Headers('x-order-token') headerToken: string | undefined,
  ) {
    return this.orders.view(id, headerToken ?? queryToken);
  }
}
