import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ClaimStartDto, ClaimVerifyDto } from './claim.dto';
import { ClaimService } from './claim.service';

const ONE_HOUR = 3600_000;
const ONE_MINUTE = 60_000;

/**
 * The gift recipient's claim link, `/claim/{token}` (F08, GR-30). The link only shows the mystery card and
 * verifies an email; once verified, the recipient continues on their private cast link.
 */
@Controller('claim')
@UseGuards(ThrottlerGuard)
export class ClaimController {
  constructor(private readonly claims: ClaimService) {}

  @Get(':token')
  @Throttle({ default: { limit: 60, ttl: ONE_MINUTE } })
  view(@Param('token') token: string) {
    return this.claims.view(token);
  }

  /** Sends G06 with a code and a link. */
  @Post(':token/start')
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: ONE_HOUR } })
  start(@Param('token') token: string, @Body() dto: ClaimStartDto) {
    return this.claims.start(token, dto);
  }

  /** Claims the gift. Answers the recipient's cast link token. */
  @Post(':token/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: ONE_HOUR } })
  verify(@Param('token') token: string, @Body() dto: ClaimVerifyDto) {
    if ((dto.code === undefined) === (dto.linkToken === undefined)) {
      throw new BadRequestException({
        error: 'code_or_link',
        message: 'Send either the code or the link token.',
      });
    }
    return this.claims.verify(token, dto);
  }
}
