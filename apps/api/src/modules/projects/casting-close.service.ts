import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ProjectStatus } from '@guestrole/shared';
import { DataSource } from 'typeorm';
import { StripeGateway } from '../stripe/stripe.gateway';
import { Project } from './entities/project.entity';
import { ProjectLifecycleService, type TransitionTrigger } from './project-lifecycle.service';

/** CM03: what closing casting now means, shown before the creator confirms. */
export interface FinishCastingPreview {
  status: ProjectStatus;
  closesAt: string | null;
  /** Paid orders (no refund pending). */
  spotsSold: number;
  totalSpots: number;
  /** Fans on Stripe right now; their sessions are expired at close. */
  pendingCheckouts: number;
  /** Paid gifts not claimed yet; they stay outstanding into production. */
  unclaimedGifts: number;
  /** Paid cast members whose materials are incomplete or need a replacement; kept into production. */
  incompleteMaterials: number;
}

/**
 * Finish casting (GR-23) for the creator's button and the deadline job: the
 * lifecycle transition (pending checkouts released in its transaction), then
 * the released Stripe sessions expired after commit. Idempotent: a second
 * call, from either path, changes nothing and sends nothing.
 */
@Injectable()
export class CastingCloseService {
  private readonly logger = new Logger(CastingCloseService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly lifecycle: ProjectLifecycleService,
    private readonly stripe: StripeGateway,
  ) {}

  async preview(creatorId: string, projectId: string): Promise<FinishCastingPreview> {
    const project = await this.owned(creatorId, projectId);
    const [row] = await this.db.query(
      `WITH project_roles AS (SELECT "id", "total_spots", "deleted_at" FROM "roles" WHERE "project_id" = $1),
       paid AS (
         SELECT o."id", o."is_gift" FROM "orders" o
          WHERE o."role_id" IN (SELECT "id" FROM project_roles)
            AND o."payment_status" = 'paid' AND o."needs_refund" = false
       )
       SELECT
         (SELECT count(*) FROM paid)::int AS "spotsSold",
         (SELECT coalesce(sum("total_spots"), 0) FROM project_roles WHERE "deleted_at" IS NULL)::int AS "totalSpots",
         (SELECT count(*) FROM "orders" o WHERE o."role_id" IN (SELECT "id" FROM project_roles)
             AND o."payment_status" = 'pending')::int AS "pendingCheckouts",
         (SELECT count(*) FROM "gifts" g JOIN paid ON paid."id" = g."order_id"
           WHERE g."claim_status" = 'unclaimed')::int AS "unclaimedGifts",
         (SELECT count(*) FROM "participants" pa JOIN paid ON paid."id" = pa."order_id"
           WHERE pa."materials_status" <> 'submitted')::int AS "incompleteMaterials"`,
      [project.id],
    );
    return {
      status: project.status,
      closesAt: project.closesAt?.toISOString() ?? null,
      ...(row as Omit<FinishCastingPreview, 'status' | 'closesAt'>),
    };
  }

  /** The creator's Finish casting button (CM03 confirm). */
  async finishByCreator(creatorId: string, projectId: string) {
    const project = await this.owned(creatorId, projectId);
    if (project.status === ProjectStatus.Draft) {
      throw new ConflictException({
        error: 'project_not_live',
        message: 'Publish the project before finishing casting.',
      });
    }
    return this.finish(projectId, 'creator');
  }

  async finish(projectId: string, trigger: TransitionTrigger) {
    const result = await this.lifecycle.finishCasting(projectId, trigger);
    for (const sessionId of result.releasedSessionIds ?? []) {
      // Best effort: if a payment still completes, the webhook refunds it (casting is closed).
      await this.stripe.expireCheckoutSession(sessionId).catch((err: Error) => {
        this.logger.warn(
          `Could not expire a Stripe session at close of ${projectId}: ${err.message}`,
        );
      });
    }
    return result;
  }

  private async owned(creatorId: string, projectId: string): Promise<Project> {
    const project = await this.db.getRepository(Project).findOneBy({ id: projectId });
    if (!project || project.creatorId !== creatorId)
      throw new NotFoundException('Project not found');
    return project;
  }
}
