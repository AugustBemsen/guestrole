import { GoneException, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ActionTokenPurpose,
  CAST_LINK_GRACE_DAYS,
  CAST_LINK_TTL_SECONDS,
  ProjectStatus,
} from '@guestrole/shared';
import { DataSource, type EntityManager } from 'typeorm';
import { ActionTokensService } from '../auth/action-tokens.service';
import { Participant } from '../orders/entities/participant.entity';
import { Project } from '../projects/entities/project.entity';
import { Role } from '../roles/entities/role.entity';

const DAY_MS = 24 * 3600 * 1000;

/**
 * The fan's secure casting page link, `/cast/{token}` (GR-53). Fans never have
 * accounts: this link, in every order email, is how they reach their casting
 * details and materials. Only the token hash is stored; one link per email,
 * every one valid until CAST_LINK_GRACE_DAYS after release or cancellation.
 */
@Injectable()
export class CastLinkService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly tokens: ActionTokensService,
  ) {}

  /** A fresh link for a participant. Raw token: put it in an email, never log or store it. */
  async issue(participantId: string, em?: EntityManager): Promise<{ token: string; path: string }> {
    const { token } = await this.tokens.issue(
      ActionTokenPurpose.ParticipantAccess,
      participantId,
      CAST_LINK_TTL_SECONDS,
      em,
    );
    return { token, path: castPath(token) };
  }

  /** Every link of a participant stops working (admin, GR-32). */
  revokeAll(participantId: string, em?: EntityManager): Promise<void> {
    return this.tokens.revokeAll(ActionTokenPurpose.ParticipantAccess, participantId, em);
  }

  /**
   * The participant a raw link belongs to. 401 `link_invalid` for an unknown,
   * expired or revoked token; 410 `link_expired` once the project ended more
   * than CAST_LINK_GRACE_DAYS ago. Both pages offer "Send me a new link".
   */
  async resolve(raw: string | undefined, now = new Date()): Promise<string> {
    const live = raw ? await this.tokens.verify(ActionTokenPurpose.ParticipantAccess, raw) : null;
    if (!live) {
      throw new UnauthorizedException({
        error: 'link_invalid',
        message: 'This link is invalid or has expired. Ask for a new one.',
      });
    }
    const participant = await this.db
      .getRepository(Participant)
      .findOne({ where: { id: live.subjectId }, select: { id: true, roleId: true } });
    const role =
      participant &&
      (await this.db.getRepository(Role).findOne({
        where: { id: participant.roleId },
        withDeleted: true,
        select: { id: true, projectId: true },
      }));
    const project =
      role && (await this.db.getRepository(Project).findOneBy({ id: role.projectId }));
    if (!participant || !project) {
      throw new UnauthorizedException({ error: 'link_invalid', message: 'This link is invalid.' });
    }
    const endedAt =
      project.status === ProjectStatus.Released
        ? project.releasedAt
        : project.status === ProjectStatus.Cancelled
          ? project.cancelledAt
          : null;
    if (endedAt && now.getTime() > endedAt.getTime() + CAST_LINK_GRACE_DAYS * DAY_MS) {
      throw new GoneException({
        error: 'link_expired',
        message: 'This project ended a while ago, so this link no longer works.',
      });
    }
    return participant.id;
  }
}

export const castPath = (token: string) => `/cast/${encodeURIComponent(token)}`;
