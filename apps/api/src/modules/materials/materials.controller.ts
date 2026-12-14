import { Throttle } from '@nestjs/throttler';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';
import { CurrentParticipant, ParticipantGuard } from '../participants/participant.guard';
import { ParticipantsService } from '../participants/participants.service';
import { MediaService, mediaKindOf } from './media.service';

export class CreateUploadDto {
  /** Material slot, for example `photo_selfie`, `photo_left`, `voice_line`. */
  @IsString()
  @Matches(/^[a-z0-9_]{1,40}$/)
  slot!: string;

  @IsString()
  mime!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  sizeBytes!: number;
}

export class DownloadQueryDto {
  @IsOptional()
  @IsIn(['original', 'preview'])
  variant?: 'original' | 'preview';
}

/**
 * Fan side of personal media. The fan never logs in: every call carries the
 * participant draft token (cookie, or header `X-Participant-Token`), and the
 * participant ID comes from the token, never from the request. Creator and
 * admin downloads come with creator auth (GR-6).
 */
@Controller('materials')
@UseGuards(ParticipantGuard)
export class MaterialsController {
  constructor(
    private readonly media: MediaService,
    private readonly participants: ParticipantsService,
  ) {}

  /** The slot must be one of the role's slots and the file must be that slot's kind (GR-13). */
  /** 30 upload URLs a minute per IP (GR-34): a full casting is about 10 files. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('uploads')
  async createUpload(@CurrentParticipant() participantId: string, @Body() body: CreateUploadDto) {
    const slot = await this.participants.slotFor(participantId, body.slot);
    const kind = mediaKindOf(body.mime);
    if (kind && kind !== slot.kind) {
      throw new UnprocessableEntityException({ error: 'wrong_kind_for_slot', expected: slot.kind });
    }
    return this.media.createUploadUrl({ participantId, ...body });
  }

  @Post(':id/confirm')
  @HttpCode(200)
  async confirm(
    @CurrentParticipant() participantId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.participants.assertDraftEditable(participantId);
    return this.media.confirmUpload(id, participantId);
  }

  @Get(':id/download')
  download(
    @CurrentParticipant() participantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DownloadQueryDto,
  ) {
    return this.media.createDownloadUrl(id, { kind: 'participant', participantId }, query.variant);
  }
}
