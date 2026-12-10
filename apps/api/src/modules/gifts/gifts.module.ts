import { Module } from '@nestjs/common';
import { CastingModule } from '../casting/casting.module';
import { CheckoutModule } from '../checkout/checkout.module';
import { EmailsModule } from '../emails/emails.module';
import { GiftTokensModule } from './gift-tokens.module';
import { ParticipantAccessModule } from '../participant-access/participant-access.module';
import { StorageModule } from '../storage/storage.module';
import { ClaimController } from './claim.controller';
import { ClaimService } from './claim.service';
import { GiftsController } from './gifts.controller';
import { GiftsService } from './gifts.service';

@Module({
  imports: [
    CheckoutModule,
    CastingModule,
    EmailsModule,
    GiftTokensModule,
    ParticipantAccessModule,
    StorageModule,
  ],
  controllers: [GiftsController, ClaimController],
  providers: [GiftsService, ClaimService],
  exports: [GiftsService],
})
export class GiftsModule {}
