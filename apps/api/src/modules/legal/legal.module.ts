import { Module } from '@nestjs/common';
import { EmailsModule } from '../emails/emails.module';
import { LegalController } from './legal.controller';
import { LegalService } from './legal.service';

@Module({
  imports: [EmailsModule],
  controllers: [LegalController],
  providers: [LegalService],
})
export class LegalModule {}
