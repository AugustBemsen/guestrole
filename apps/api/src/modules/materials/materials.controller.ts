import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { ActionTokenPurpose } from '@guestrole/shared';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';
import { ActionTokensService } from '../auth/action-tokens.service';
import { MediaService } from './media.service';

export class CreateUploadDto {
  /** Material slot, for example `photo_front`, `photo_left`, `voice_line`. */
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

export const PARTICIPANT_TOKEN_HEADER = 'x-participant-token';

/**
 * Fan side of personal media. The fan never logs in: every call carries the
 * participant's action token (header `X-Participant-Token`), and the
 * participant ID comes from the token, never from the request. Creator and
 * admin downloads come with creator auth (GR-6).
 */
@Controller('materials')
export class MaterialsController {
  constructor(
    private readonly media: MediaService,
    private readonly tokens: ActionTokensService,
  ) {}

  @Post('uploads')
  async createUpload(
    @Headers(PARTICIPANT_TOKEN_HEADER) token: string | undefined,
    @Body() body: CreateUploadDto,
  ) {
    const participantId = await this.participantFrom(token);
    return this.media.createUploadUrl({ participantId, ...body });
  }

  @Post(':id/confirm')
  @HttpCode(200)
  async confirm(
    @Headers(PARTICIPANT_TOKEN_HEADER) token: string | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.media.confirmUpload(id, await this.participantFrom(token));
  }

  @Get(':id/download')
  async download(
    @Headers(PARTICIPANT_TOKEN_HEADER) token: string | undefined,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DownloadQueryDto,
  ) {
    const participantId = await this.participantFrom(token);
    return this.media.createDownloadUrl(id, { kind: 'participant', participantId }, query.variant);
  }

  private async participantFrom(token: string | undefined): Promise<string> {
    const live = await this.tokens.verify(ActionTokenPurpose.ParticipantDraft, token);
    if (!live) throw new UnauthorizedException('Invalid or expired link');
    return live.subjectId;
  }
}
