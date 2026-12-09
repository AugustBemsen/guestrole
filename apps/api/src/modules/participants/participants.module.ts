import { Global, Module } from '@nestjs/common';
import { ParticipantGuard } from './participant.guard';
import { ParticipantsController } from './participants.controller';
import { ParticipantsService } from './participants.service';

@Global()
@Module({
  controllers: [ParticipantsController],
  providers: [ParticipantsService, ParticipantGuard],
  exports: [ParticipantsService, ParticipantGuard],
})
export class ParticipantsModule {}
