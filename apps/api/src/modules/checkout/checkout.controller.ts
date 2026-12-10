import { Throttle } from '@nestjs/throttler';
import { Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentParticipant, ParticipantGuard } from '../participants/participant.guard';
import { CheckoutService } from './checkout.service';

/**
 * F05 Pay (GR-14). No body: price, commission and spot come from the server
 * and the participant from the draft token, so a tampered body changes nothing.
 */
@Controller('checkout')
@UseGuards(ParticipantGuard)
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  /** 20 checkouts an hour per IP (GR-34). */
  @Throttle({ default: { limit: 20, ttl: 3600_000 } })
  @Post()
  @HttpCode(200)
  start(@CurrentParticipant() participantId: string) {
    return this.checkout.checkout(participantId);
  }

  /** Called by F05 when Stripe sends the fan back with `?cancelled=1`. */
  @Post('cancel')
  @HttpCode(200)
  cancel(@CurrentParticipant() participantId: string) {
    return this.checkout.cancel(participantId);
  }
}
