import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ProjectStatus,
  RELEASE_URL_HOSTS,
  RELEASE_URL_MAX_LENGTH,
  REVIEW_WINDOW_DAYS,
} from '@guestrole/shared';
import { DataSource } from 'typeorm';
import { castMembers } from '../materials/cast-materials';
import { Project } from './entities/project.entity';
import { ProjectLifecycleService } from './project-lifecycle.service';

/** CM04: what releasing means, before the creator confirms. */
export interface ReleaseProjectPreview {
  status: ProjectStatus;
  /** Only an in-production project can be released. */
  canRelease: boolean;
  /** Cast members who get P09 (paid, not refunding, gifts once claimed). */
  castCount: number;
  /** Of those, mystery gift recipients (their buyers get P10). */
  giftRecipients: number;
  /** Paid gifts never claimed: neither recipient nor buyer is emailed at release. */
  unclaimedGifts: number;
  /** Replacement requests still open; release closes them. */
  openReplacements: number;
  /** Studio warns for a release URL on any other host. */
  knownHosts: readonly string[];
  reviewWindowDays: number;
}

export interface ReleaseResult {
  status: ProjectStatus;
  releaseUrl: string | null;
  releaseMessage: string | null;
  releasedAt: string | null;
  /** False for a URL outside RELEASE_URL_HOSTS: allowed, but Studio should have warned. */
  hostKnown: boolean;
  /** False when the project was already released (double submit): nothing was sent again. */
  changed: boolean;
}

/**
 * An https URL with a host, no credentials, at most 2048 characters. Returns
 * the normalised URL and whether its host is a known video platform.
 */
export function checkReleaseUrl(raw: string): { url: string; hostKnown: boolean } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw invalidUrl();
  }
  if (url.protocol !== 'https:' || !url.hostname.includes('.') || url.username || url.password) {
    throw invalidUrl();
  }
  const href = url.toString();
  if (href.length > RELEASE_URL_MAX_LENGTH) throw invalidUrl();
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const hostKnown = RELEASE_URL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  return { url: href, hostKnown };
}

function invalidUrl() {
  return new UnprocessableEntityException({
    error: 'invalid_release_url',
    message: 'Enter the full https link to the video.',
  });
}

/**
 * Release a project (GR-25, CM04). The lifecycle transition saves the URL and
 * message, schedules payouts and closes replacements; P09, P10 and C-E10 go
 * out from the outbox after commit, once (double submits are no-ops).
 */
@Injectable()
export class ProjectReleaseService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly lifecycle: ProjectLifecycleService,
  ) {}

  async preview(creatorId: string, projectId: string): Promise<ReleaseProjectPreview> {
    const project = await this.owned(creatorId, projectId);
    const members = await castMembers(this.db.manager, creatorId, projectId);
    const [{ unclaimed, replacements }]: { unclaimed: number; replacements: number }[] =
      await this.db.query(
        `SELECT
           (SELECT count(*)::int FROM "orders" o JOIN "roles" r ON r."id" = o."role_id"
              JOIN "gifts" g ON g."order_id" = o."id"
             WHERE r."project_id" = $1 AND o."payment_status" = 'paid' AND o."needs_refund" = false
               AND g."claim_status" <> 'claimed') AS "unclaimed",
           (SELECT count(*)::int FROM "replacement_requests" rr
              JOIN "participants" p ON p."id" = rr."participant_id" JOIN "roles" r ON r."id" = p."role_id"
             WHERE r."project_id" = $1 AND rr."status" = 'open') AS "replacements"`,
        [project.id],
      );
    return {
      status: project.status,
      canRelease: project.status === ProjectStatus.InProduction,
      castCount: members.length,
      giftRecipients: members.filter((m) => m.isGift).length,
      unclaimedGifts: unclaimed,
      openReplacements: replacements,
      knownHosts: RELEASE_URL_HOSTS,
      reviewWindowDays: REVIEW_WINDOW_DAYS,
    };
  }

  /** CM04 confirm. 409 `InvalidTransition` unless in production; a released project answers unchanged. */
  async release(
    creatorId: string,
    projectId: string,
    input: { releaseUrl: string; message?: string | null },
  ): Promise<ReleaseResult> {
    await this.owned(creatorId, projectId);
    const { url, hostKnown } = checkReleaseUrl(input.releaseUrl);
    const { project, changed } = await this.lifecycle.release(projectId, {
      releaseUrl: url,
      message: input.message,
    });
    return {
      status: project.status,
      releaseUrl: project.releaseUrl,
      releaseMessage: project.releaseMessage,
      releasedAt: project.releasedAt?.toISOString() ?? null,
      hostKnown: project.releaseUrl ? checkReleaseUrl(project.releaseUrl).hostKnown : hostKnown,
      changed,
    };
  }

  private async owned(creatorId: string, projectId: string): Promise<Project> {
    const project = await this.db.getRepository(Project).findOneBy({ id: projectId });
    if (!project || project.creatorId !== creatorId)
      throw new NotFoundException('Project not found');
    return project;
  }
}
