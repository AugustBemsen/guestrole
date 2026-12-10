import { Controller, Get, Header, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { CastingService } from './casting.service';

/** Availability may be at most this old (GR-11: no long caching of spots left). */
const CACHE = 'public, max-age=10';

/**
 * Public casting pages for fans (GR-11: F02 creator, F01 casting page, F03
 * role). No login, read only, rate limited per IP. An old slug resolves to the
 * creator; the response's `creator.slug` is the one to show in the URL.
 */
@Controller('public/creators/:slug')
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 300, ttl: 60_000 } })
export class CastingController {
  constructor(private readonly casting: CastingService) {}

  @Get()
  @Header('Cache-Control', CACHE)
  creator(@Param('slug') slug: string) {
    return this.casting.creatorPage(slug);
  }

  @Get('projects/:shortId')
  @Header('Cache-Control', CACHE)
  project(@Param('slug') slug: string, @Param('shortId') shortId: string) {
    return this.casting.castingPage(slug, shortId);
  }

  @Get('projects/:shortId/roles/:roleId')
  @Header('Cache-Control', CACHE)
  role(
    @Param('slug') slug: string,
    @Param('shortId') shortId: string,
    @Param('roleId', new ParseUUIDPipe({ errorHttpStatusCode: 404 })) roleId: string,
  ) {
    return this.casting.rolePage(slug, shortId, roleId);
  }
}
