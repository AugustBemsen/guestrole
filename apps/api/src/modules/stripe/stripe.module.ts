import { Global, Module } from '@nestjs/common';
import { EmailsModule } from '../emails/emails.module';
import { ConnectController } from './connect.controller';
import { ConnectService } from './connect.service';
import { STRIPE_CONFIG, type StripeConfig, stripeConfigFromEnv } from './stripe.config';
import { StripeGateway, StripeSdkGateway } from './stripe.gateway';

@Global()
@Module({
  imports: [EmailsModule],
  controllers: [ConnectController],
  providers: [
    { provide: STRIPE_CONFIG, useFactory: () => stripeConfigFromEnv() },
    {
      provide: StripeGateway,
      inject: [STRIPE_CONFIG],
      useFactory: (config: StripeConfig) => new StripeSdkGateway(config),
    },
    ConnectService,
  ],
  exports: [STRIPE_CONFIG, StripeGateway, ConnectService],
})
export class StripeModule {}
