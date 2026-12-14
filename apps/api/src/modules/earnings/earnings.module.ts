import { Module } from '@nestjs/common';
import { EmailsModule } from '../emails/emails.module';
import { CreatorPayoutJob } from './creator-payout.job';
import { EarningsController } from './earnings.controller';
import { EarningsNoticeJob } from './earnings-notice.job';
import { EarningsService } from './earnings.service';
import { PayoutsService } from './payouts.service';

@Module({
  imports: [EmailsModule],
  controllers: [EarningsController],
  providers: [EarningsService, PayoutsService, EarningsNoticeJob, CreatorPayoutJob],
  exports: [EarningsService, PayoutsService, CreatorPayoutJob],
})
export class EarningsModule {}
