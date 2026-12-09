import {
  Body,
  Controller,
  Get,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { CurrentParticipant } from '../participants/participant.guard';
import { ConsentDto } from '../participants/participants.dto';
import { CastLinkGuard } from './cast-link.guard';
import { CastConfirmDto, CastUploadDto, ResendLinkDto } from './cast.dto';
import { CastService } from './cast.service';

const ONE_HOUR = 3600_000;
const ONE_MINUTE = 60_000;

/**
 * The fan's casting page (GR-53). No login: every route under /cast/:token
 * resolves the participant from the token (CastLinkGuard) and never trusts an
 * ID from the request. Token lookups are rate limited per IP.
 */
@Controller('cast')
@UseGuards(ThrottlerGuard)
export class CastController {
  constructor(private readonly cast: CastService) {}

  /** "Send me a new link". Same answer whether or not the email has a casting. */
  @Post('resend-link')
  @HttpCode(202)
  @Throttle({ default: { limit: 5, ttl: ONE_HOUR } })
  async resendLink(@Body() dto: ResendLinkDto) {
    await this.cast.requestLink(dto.email);
    return { sent: true };
  }

  @Get(':token')
  @UseGuards(CastLinkGuard)
  @Throttle({ default: { limit: 60, ttl: ONE_MINUTE } })
  details(@CurrentParticipant() participantId: string) {
    return this.cast.details(participantId);
  }

  @Get(':token/materials')
  @UseGuards(CastLinkGuard)
  @Throttle({ default: { limit: 60, ttl: ONE_MINUTE } })
  materials(@CurrentParticipant() participantId: string) {
    return this.cast.materials(participantId);
  }

  @Post(':token/materials/upload-url')
  @UseGuards(CastLinkGuard)
  @Throttle({ default: { limit: 30, ttl: ONE_MINUTE } })
  createUpload(@CurrentParticipant() participantId: string, @Body() dto: CastUploadDto) {
    return this.cast.createUpload(participantId, dto);
  }

  @Post(':token/materials/confirm')
  @HttpCode(200)
  @UseGuards(CastLinkGuard)
  @Throttle({ default: { limit: 30, ttl: ONE_MINUTE } })
  confirm(@CurrentParticipant() participantId: string, @Body() dto: CastConfirmDto) {
    return this.cast.confirmUpload(participantId, dto.materialId);
  }

  /** F04 gift variant (GR-30): the recipient's consent, before they submit. */
  @Post(':token/consent')
  @HttpCode(200)
  @UseGuards(CastLinkGuard)
  @Throttle({ default: { limit: 20, ttl: ONE_MINUTE } })
  consent(@CurrentParticipant() participantId: string, @Body() dto: ConsentDto, @Ip() ip: string) {
    return this.cast.recipientConsent(participantId, dto, ip);
  }

  /** F04 gift variant "Submit": consent and required photos are in; the creator gets them now. */
  @Post(':token/submit')
  @HttpCode(200)
  @UseGuards(CastLinkGuard)
  @Throttle({ default: { limit: 10, ttl: ONE_MINUTE } })
  submit(@CurrentParticipant() participantId: string) {
    return this.cast.submitGift(participantId);
  }

  /** A cast update's private media (GR-22), only for an update this fan received: a 5-minute inline link. */
  @Get(':token/updates/:updateId/media')
  @UseGuards(CastLinkGuard)
  @Throttle({ default: { limit: 30, ttl: ONE_MINUTE } })
  updateMedia(
    @CurrentParticipant() participantId: string,
    @Param('updateId', ParseUUIDPipe) updateId: string,
  ) {
    return this.cast.updateMedia(participantId, updateId);
  }

  /** F04 replacement variant (GR-21): `/cast/{token}?request={id}`. */
  @Get(':token/replacements/:requestId')
  @UseGuards(CastLinkGuard)
  @Throttle({ default: { limit: 60, ttl: ONE_MINUTE } })
  replacement(
    @CurrentParticipant() participantId: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    return this.cast.replacement(participantId, requestId);
  }

  /** Submit once every requested slot has a new file. */
  @Post(':token/replacements/:requestId/submit')
  @HttpCode(200)
  @UseGuards(CastLinkGuard)
  @Throttle({ default: { limit: 10, ttl: ONE_MINUTE } })
  submitReplacement(
    @CurrentParticipant() participantId: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    return this.cast.submitReplacement(participantId, requestId);
  }
}
