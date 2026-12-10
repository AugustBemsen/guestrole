import { Module } from '@nestjs/common';
import { GIFT_TOKENS_CONFIG, giftTokensConfigFromEnv } from './gift-tokens';

/** The gift link key, shared by checkout, the webhook's emails, F06 and F07 (GR-29). */
@Module({
  providers: [{ provide: GIFT_TOKENS_CONFIG, useFactory: () => giftTokensConfigFromEnv() }],
  exports: [GIFT_TOKENS_CONFIG],
})
export class GiftTokensModule {}
