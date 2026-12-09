import { Module } from '@nestjs/common';
import { EmailsModule } from '../emails/emails.module';
import { EarningsController } from './earnings.controller';
import { EarningsNoticeJob } from './earnings-notice.job';
import { EarningsService } from './earnings.service';
import { PayoutsService } from './payouts.service';

@Module({
  imports: [EmailsModule],
  controllers: [EarningsController],
  providers: [EarningsService, PayoutsService, EarningsNoticeJob],
  exports: [EarningsService, PayoutsService],
})
export class EarningsModule {}
