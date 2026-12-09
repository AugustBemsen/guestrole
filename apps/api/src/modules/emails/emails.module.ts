import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GiftTokensModule } from '../gifts/gift-tokens.module';
import { EMAIL_CONFIG, type EmailConfig, emailConfigFromEnv } from './email.config';
import { EmailProvider } from './email.provider';
import { EmailOutboxJob } from './email-outbox.job';
import { EmailService } from './email.service';
import { EmailsController } from './emails.controller';
import { EmailEvent } from './entities/email-event.entity';
import { PreviewEmailProvider } from './preview.provider';
import { ResendEmailProvider } from './resend.provider';

@Module({
  imports: [TypeOrmModule.forFeature([EmailEvent]), GiftTokensModule],
  controllers: [EmailsController],
  providers: [
    { provide: EMAIL_CONFIG, useFactory: () => emailConfigFromEnv() },
    {
      provide: EmailProvider,
      inject: [EMAIL_CONFIG],
      useFactory: (config: EmailConfig) =>
        config.provider === 'resend'
          ? new ResendEmailProvider(config.resendApiKey ?? '')
          : new PreviewEmailProvider(config.previewDir),
    },
    EmailService,
    EmailOutboxJob,
  ],
  exports: [EmailService, EMAIL_CONFIG],
})
export class EmailsModule {}
