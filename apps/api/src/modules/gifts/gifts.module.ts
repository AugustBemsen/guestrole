import { Module } from '@nestjs/common';
import { CastingModule } from '../casting/casting.module';
import { CheckoutModule } from '../checkout/checkout.module';
import { EmailsModule } from '../emails/emails.module';
import { GiftTokensModule } from './gift-tokens.module';
import { GiftsController } from './gifts.controller';
import { GiftsService } from './gifts.service';

@Module({
  imports: [CheckoutModule, CastingModule, EmailsModule, GiftTokensModule],
  controllers: [GiftsController],
  providers: [GiftsService],
  exports: [GiftsService],
})
export class GiftsModule {}
