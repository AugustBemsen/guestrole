import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ActionTokenPurpose } from '@guestrole/shared';
import type { Request } from 'express';
import { ActionTokensService } from '../auth/action-tokens.service';

export const PARTICIPANT_TOKEN_HEADER = 'x-participant-token';
export const PARTICIPANT_COOKIE = 'gr_participant';

type ParticipantRequest = Request & { participantId?: string };

export function participantTokenFrom(req: Request): string | undefined {
  const header = req.headers[PARTICIPANT_TOKEN_HEADER];
  if (typeof header === 'string' && header) return header;
  return (req.cookies as Record<string, string> | undefined)?.[PARTICIPANT_COOKIE];
}

/**
 * Fans never log in. A participant draft is reached with its action token
 * (httpOnly cookie, or the `X-Participant-Token` header for API tools). The
 * participant ID always comes from the token, never from the request.
 */
@Injectable()
export class ParticipantGuard implements CanActivate {
  constructor(private readonly tokens: ActionTokensService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ParticipantRequest>();
    const live = await this.tokens.verify(
      ActionTokenPurpose.ParticipantDraft,
      participantTokenFrom(req),
    );
    if (!live) {
      throw new UnauthorizedException({
        error: 'draft_expired',
        message: 'Invalid or expired link',
      });
    }
    req.participantId = live.subjectId;
    return true;
  }
}

/** The participant ID from ParticipantGuard. */
export const CurrentParticipant = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const id = ctx.switchToHttp().getRequest<ParticipantRequest>().participantId;
  if (!id) throw new UnauthorizedException();
  return id;
});
