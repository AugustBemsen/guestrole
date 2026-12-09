import { Throttle } from '@nestjs/throttler';
import { Body, Controller, Get, HttpCode, Inject, Ip, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { PARTICIPANT_DRAFT_TTL_SECONDS } from '@guestrole/shared';

import { AUTH_CONFIG, type AuthConfig } from '../auth/auth.config';
import { CurrentParticipant, PARTICIPANT_COOKIE, ParticipantGuard } from './participant.guard';
import { ConsentDto, CreateParticipantDto } from './participants.dto';
import { ParticipantsService } from './participants.service';

/**
 * Personal participant drafts (F04, GR-13). Creating a draft sets an httpOnly
 * cookie (2 h) so a refresh resumes progress; the token is also returned for
 * API tools, which send it as `X-Participant-Token`.
 */
@Controller('participants')
export class ParticipantsController {
  constructor(
    private readonly participants: ParticipantsService,
    @Inject(AUTH_CONFIG) private readonly auth: AuthConfig,
  ) {}

  /** 20 new drafts an hour per IP (GR-34). */
  @Throttle({ default: { limit: 20, ttl: 3600_000 } })
  @Post()
  async create(@Body() dto: CreateParticipantDto, @Res({ passthrough: true }) res: Response) {
    const { token, draft } = await this.participants.createDraft(dto);
    res.cookie(PARTICIPANT_COOKIE, token, {
      httpOnly: true,
      secure: this.auth.secureCookies,
      sameSite: 'lax',
      path: '/api',
      maxAge: PARTICIPANT_DRAFT_TTL_SECONDS * 1000,
    });
    return { token, draft };
  }

  @Get('me')
  @UseGuards(ParticipantGuard)
  me(@CurrentParticipant() participantId: string) {
    return this.participants.getDraft(participantId);
  }

  @Post('me/consent')
  @HttpCode(200)
  @UseGuards(ParticipantGuard)
  consent(@CurrentParticipant() participantId: string, @Body() dto: ConsentDto, @Ip() ip: string) {
    return this.participants.recordConsent(participantId, dto, ip);
  }
}
