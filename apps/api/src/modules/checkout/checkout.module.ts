import { Module } from '@nestjs/common';
import { EmailsModule } from '../emails/emails.module';
import { CheckoutController } from './checkout.controller';
import { CheckoutService } from './checkout.service';
import { ReservationSweeperJob } from './reservation-sweeper.job';

@Module({
  imports: [EmailsModule],
  controllers: [CheckoutController],
  providers: [CheckoutService, ReservationSweeperJob],
  exports: [CheckoutService],
})
export class CheckoutModule {}
