import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { CastLinkService } from './cast-link.service';

/**
 * Every /cast/:token request is checked here: the participant comes from the
 * token in the path, never from the body or another parameter. Sets the same
 * request field as ParticipantGuard, so @CurrentParticipant() works.
 */
@Injectable()
export class CastLinkGuard implements CanActivate {
  constructor(private readonly links: CastLinkService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { participantId?: string }>();
    const token = typeof req.params.token === 'string' ? req.params.token : undefined;
    req.participantId = await this.links.resolve(token);
    return true;
  }
}
