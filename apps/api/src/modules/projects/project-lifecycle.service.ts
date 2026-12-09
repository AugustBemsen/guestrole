import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ACTIVE_PROJECT_STATUSES,
  CONSENT_VERSION,
  MIN_ROLE_PRICE_CENTS,
  PROJECT_TYPES,
  PaymentStatus,
  ProjectStatus,
  PUBLISH_REQUIRED_PROJECT_FIELDS,
  RefundReason,
  REVIEW_WINDOW_DAYS,
  SpotState,
} from '@guestrole/shared';
import { DataSource, type EntityManager, In, Not } from 'typeorm';
import { releaseOrder } from '../checkout/checkout.service';
import { Creator } from '../creators/creator.entity';
import { requestRefund } from '../payments/refunds';
import { ProjectEvent, recordEvent } from '../events/domain-events';
import { Role } from '../roles/entities/role.entity';
import { Spot } from '../roles/entities/spot.entity';
import { Project } from './entities/project.entity';
import {
  InvalidTransitionError,
  type LifecycleAction,
  type PublishBlocker,
  PublishBlockedError,
} from './lifecycle.errors';

/** Who caused a transition; stored on the domain event. */
export type TransitionTrigger = 'creator' | 'deadline' | 'admin';

export interface TransitionResult {
  project: Project;
  /** False when the project was already in the target state (idempotent no-op). */
  changed: boolean;
  /**
   * Stripe sessions of pending checkouts this transition released (finish
   * casting, cancel). Expire them after commit; a payment that still lands is
   * refunded by the webhook because casting is no longer open (GR-15).
   */
  releasedSessionIds?: string[];
  /** Orders owed a refund by this transition (cancel); send them with the refund job after commit. */
  refundOrderIds?: string[];
}

/**
 * The only code that changes `projects.status` (GR-5).
 *
 *   draft ──publish──▶ casting_open ──finishCasting──▶ in_production ──release──▶ released
 *     │                     │                               │
 *  deleteDraft              └────────── cancel ─────────────┴──▶ cancelled
 *
 * Each transition runs in one transaction with the project row locked
 * (SELECT … FOR UPDATE) and records a domain event in the same transaction.
 * Calling a transition on a project already in its target state succeeds with
 * `changed: false` and no event, so the deadline job and a manual Finish
 * Casting can race safely. Side effects (emails, refunds) are driven by the
 * events after commit, never inside the transaction.
 */
@Injectable()
export class ProjectLifecycleService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  publish(projectId: string, trigger: TransitionTrigger = 'creator') {
    return this.transition(projectId, 'publish', async (em, project) => {
      if (project.status === ProjectStatus.CastingOpen) return false;
      this.assertFrom('publish', project, [ProjectStatus.Draft]);
      const blockers = await this.publishBlockers(em, project);
      if (blockers.length) throw new PublishBlockedError(blockers);

      project.status = ProjectStatus.CastingOpen;
      project.publishedAt = new Date();
      project.releaseEstimateOriginal ??= project.releaseEstimateCurrent;
      // The AI generation disclosure is always on and shown (GR-9).
      project.disclosures = { ...project.disclosures, aiGeneration: true };
      await em.save(project);
      await this.prepareRolesForSale(em, project.id);
      await this.event(em, ProjectEvent.Published, project, trigger);
      return true;
    });
  }

  /**
   * Manual Finish Casting and the closes_at deadline job both call this
   * (through CastingCloseService, which expires the released Stripe sessions).
   * Pending checkouts are released in the same transaction (default for Q6):
   * checkout holds the project FOR SHARE while it reserves, so no reservation
   * can slip in between.
   */
  async finishCasting(
    projectId: string,
    trigger: TransitionTrigger = 'creator',
  ): Promise<TransitionResult> {
    let releasedSessionIds: string[] = [];
    const result = await this.transition(projectId, 'finishCasting', async (em, project) => {
      if (project.status === ProjectStatus.InProduction) return false;
      this.assertFrom('finishCasting', project, [ProjectStatus.CastingOpen]);
      project.status = ProjectStatus.InProduction;
      project.closedAt = new Date();
      await em.save(project);
      releasedSessionIds = await this.releasePendingOrders(em, project.id);
      await this.event(em, ProjectEvent.CastingFinished, project, trigger, {
        releasedCheckouts: releasedSessionIds.length,
      });
      return true;
    });
    return { ...result, releasedSessionIds };
  }

  /** Expires every pending order of the project's roles (deleted roles too); returns their Stripe sessions. */
  private async releasePendingOrders(em: EntityManager, projectId: string): Promise<string[]> {
    const pending: { id: string }[] = await em.query(
      `SELECT o."id" FROM "orders" o JOIN "roles" r ON r."id" = o."role_id"
        WHERE r."project_id" = $1 AND o."payment_status" = 'pending'
        ORDER BY o."id"`,
      [projectId],
    );
    const sessions: string[] = [];
    for (const { id } of pending) {
      const released = await releaseOrder(em, id, PaymentStatus.Expired, { notifyFan: false });
      if (released.sessionId) sessions.push(released.sessionId);
    }
    return sessions;
  }

  /**
   * Release (GR-25). In one transaction: the release URL and message saved,
   * every paid order's earnings due after the review window, and open
   * replacement requests closed (materials can no longer change). Release
   * emails go out from the outbox after commit. Releasing again is a no-op.
   */
  release(
    projectId: string,
    input: string | { releaseUrl: string; message?: string | null },
    trigger: TransitionTrigger = 'creator',
  ) {
    const { releaseUrl, message } =
      typeof input === 'string' ? { releaseUrl: input, message: null } : input;
    return this.transition(projectId, 'release', async (em, project) => {
      if (project.status === ProjectStatus.Released) return false;
      this.assertFrom('release', project, [ProjectStatus.InProduction]);
      project.status = ProjectStatus.Released;
      project.releaseUrl = releaseUrl;
      project.releaseMessage = message?.trim() || null;
      project.releasedAt = new Date();
      await em.save(project);
      const [, eligible]: [unknown, number] = await em.query(
        `UPDATE "orders" o SET "eligible_at" = $2::timestamptz + make_interval(days => $3), "updated_at" = now()
           FROM "roles" r
          WHERE r."id" = o."role_id" AND r."project_id" = $1
            AND o."payment_status" = 'paid' AND o."needs_refund" = false AND o."payout_status" = 'pending'`,
        [project.id, project.releasedAt.toISOString(), REVIEW_WINDOW_DAYS],
      );
      const closed = await this.closeReplacementRequests(em, project.id);
      await this.event(em, ProjectEvent.Released, project, trigger, {
        payoutsScheduled: eligible,
        closedReplacements: closed,
      });
      return true;
    });
  }

  /** Materials are final at release: open requests close and nobody stays flagged (GR-21). */
  private async closeReplacementRequests(em: EntityManager, projectId: string): Promise<number> {
    const [closed]: [{ participant_id: string }[], number] = await em.query(
      `UPDATE "replacement_requests" rr SET "status" = 'cancelled', "updated_at" = now()
         FROM "participants" p JOIN "roles" r ON r."id" = p."role_id"
        WHERE rr."participant_id" = p."id" AND r."project_id" = $1 AND rr."status" = 'open'
        RETURNING rr."participant_id"`,
      [projectId],
    );
    const ids = closed.map((r) => r.participant_id);
    if (ids.length) {
      await em.query(
        `UPDATE "participants" SET "materials_status" = 'submitted'
          WHERE "id" = ANY($1::uuid[]) AND "materials_status" = 'replacement_requested'`,
        [ids],
      );
      await em.query(
        `UPDATE "materials" SET "replacement_state" = NULL
          WHERE "participant_id" = ANY($1::uuid[]) AND "replacement_state" = 'requested'`,
        [ids],
      );
    }
    return ids.length;
  }

  /**
   * Cancel a live project (GR-24). In one transaction: pending checkouts
   * released, a full refund owed on every paid order (sent by the refund job
   * after commit), and the creator's access to materials revoked. Records are
   * kept; cancelled is terminal and frees the creator for a new project.
   */
  async cancel(
    projectId: string,
    trigger: TransitionTrigger = 'creator',
  ): Promise<TransitionResult> {
    let releasedSessionIds: string[] = [];
    let refundOrderIds: string[] = [];
    const result = await this.transition(projectId, 'cancel', async (em, project) => {
      if (project.status === ProjectStatus.Cancelled) return false;
      this.assertFrom('cancel', project, [ProjectStatus.CastingOpen, ProjectStatus.InProduction]);
      const from = project.status;
      project.status = ProjectStatus.Cancelled;
      project.cancelledAt = new Date();
      await em.save(project);
      releasedSessionIds = await this.releasePendingOrders(em, project.id);
      refundOrderIds = await this.refundPaidOrders(em, project.id);
      const revoked = await this.revokeMaterials(em, project.id);
      // Nothing left to replace (GR-21).
      await em.query(
        `UPDATE "replacement_requests" rr SET "status" = 'cancelled', "updated_at" = now()
           FROM "participants" p JOIN "roles" r ON r."id" = p."role_id"
          WHERE rr."participant_id" = p."id" AND r."project_id" = $1 AND rr."status" = 'open'`,
        [project.id],
      );
      await this.event(em, ProjectEvent.Cancelled, project, trigger, {
        from,
        releasedCheckouts: releasedSessionIds.length,
        refunds: refundOrderIds.length,
        revokedMaterials: revoked,
      });
      return true;
    });
    return { ...result, releasedSessionIds, refundOrderIds };
  }

  /**
   * Every paid order of the project (deleted roles too) is owed its money back.
   * Late payments already have their own refund; disputed orders are settled by
   * the dispute, not by a refund.
   */
  private async refundPaidOrders(em: EntityManager, projectId: string): Promise<string[]> {
    const paid: { id: string }[] = await em.query(
      `SELECT o."id" FROM "orders" o JOIN "roles" r ON r."id" = o."role_id"
        WHERE r."project_id" = $1 AND o."payment_status" = 'paid' AND o."needs_refund" = false
        ORDER BY o."created_at", o."id"`,
      [projectId],
    );
    const owed: string[] = [];
    for (const { id } of paid) {
      if (await requestRefund(em, id, RefundReason.ProjectCancelled)) owed.push(id);
    }
    return owed;
  }

  /** The creator loses access to the cast's materials at once; the files stay until the retention rule runs. */
  private async revokeMaterials(em: EntityManager, projectId: string): Promise<number> {
    const [, affected]: [unknown, number] = await em.query(
      `UPDATE "materials" m SET "access_state" = 'revoked'
         FROM "participants" p JOIN "roles" r ON r."id" = p."role_id"
        WHERE m."participant_id" = p."id" AND r."project_id" = $1
          AND m."access_state" IN ('pending_payment', 'available')`,
      [projectId],
    );
    return affected;
  }

  /** Soft deletes a draft and its roles. A draft never has orders (publish comes first). */
  deleteDraft(projectId: string, trigger: TransitionTrigger = 'creator') {
    return this.transition(projectId, 'deleteDraft', async (em, project) => {
      this.assertFrom('deleteDraft', project, [ProjectStatus.Draft]);
      await em.getRepository(Role).softDelete({ projectId: project.id });
      await em.getRepository(Project).softDelete(project.id);
      await this.event(em, ProjectEvent.DraftDeleted, project, trigger);
      return true;
    });
  }

  /**
   * Sold Out is not a status. A casting_open project is sold out when none of
   * its live roles has a spot that is available or reserved (a reserved spot
   * may still come back when its checkout expires).
   */
  async isSoldOut(projectId: string, em: EntityManager = this.dataSource.manager) {
    const project = await em.getRepository(Project).findOneBy({ id: projectId });
    if (!project) throw new NotFoundException('Project not found');
    if (project.status !== ProjectStatus.CastingOpen) return false;
    const open = await em
      .getRepository(Spot)
      .createQueryBuilder('spot')
      .innerJoin('spot.role', 'role') // soft-deleted roles are excluded by TypeORM
      .where('role.projectId = :projectId', { projectId })
      .andWhere('spot.state IN (:...states)', { states: [SpotState.Available, SpotState.Reserved] })
      .getExists();
    return !open;
  }

  /**
   * Roles go on sale with the current fan consent version, and with one spot
   * row per seat. Roles created through the API already have their spots
   * (GR-19); this fills any gap, so the invariant holds whatever wrote the role.
   */
  private async prepareRolesForSale(em: EntityManager, projectId: string) {
    await em.update(Role, { projectId }, { consentVersion: CONSENT_VERSION });
    await em.query(
      `INSERT INTO "spots" ("role_id", "spot_number", "state")
       SELECT r."id", g.n, 'available'
         FROM "roles" r
         CROSS JOIN LATERAL generate_series(1, r."total_spots") AS g(n)
        WHERE r."project_id" = $1 AND r."deleted_at" IS NULL
       ON CONFLICT ("role_id", "spot_number") DO NOTHING`,
      [projectId],
    );
  }

  /** Every reason the draft cannot be published, empty when it can. */
  async publishBlockers(em: EntityManager, project: Project): Promise<PublishBlocker[]> {
    const reasons: PublishBlocker[] = [];
    for (const field of PUBLISH_REQUIRED_PROJECT_FIELDS) {
      const value = project[field];
      if (value === null || value === undefined || value === '') {
        reasons.push({ code: 'missing_field', field: API_FIELD[field] ?? field });
      }
    }
    if (project.type && !(PROJECT_TYPES as readonly string[]).includes(project.type)) {
      reasons.push({ code: 'invalid_field', field: 'type' });
    }
    const artwork = await em
      .getRepository(Project)
      .createQueryBuilder('p')
      .select('p.id')
      .addSelect('p.artworkKey')
      .where('p.id = :id', { id: project.id })
      .getOne();
    if (!artwork?.artworkKey) reasons.push({ code: 'missing_field', field: 'artwork' });
    if (typeof project.disclosures?.modelTraining !== 'boolean') {
      reasons.push({ code: 'missing_field', field: 'modelTraining' });
    }
    if (project.closesAt && project.closesAt.getTime() <= Date.now()) {
      reasons.push({ code: 'closes_at_in_past' });
    }
    const release = project.releaseEstimateCurrent?.slice(0, 7);
    if (release) {
      if (release < new Date().toISOString().slice(0, 7)) {
        reasons.push({ code: 'release_estimate_in_past' });
      } else if (project.closesAt && release < project.closesAt.toISOString().slice(0, 7)) {
        reasons.push({ code: 'release_before_close' });
      }
    }

    const incomplete = await em
      .getRepository(Role)
      .createQueryBuilder('role')
      .select(['role.id', 'role.promisedAppearance'])
      .where('role.projectId = :id', { id: project.id })
      .andWhere("coalesce(trim(role.promisedAppearance), '') = ''")
      .orderBy('role.createdAt', 'ASC')
      .getMany();
    for (const role of incomplete) {
      reasons.push({ code: 'role_incomplete', roleId: role.id, fields: ['promisedAppearance'] });
    }

    const sellableRoles = await em
      .getRepository(Role)
      .createQueryBuilder('role')
      .where('role.projectId = :id', { id: project.id })
      .andWhere('role.priceCents >= :min', { min: MIN_ROLE_PRICE_CENTS })
      .andWhere('role.totalSpots >= 1')
      .getCount();
    if (sellableRoles === 0) reasons.push({ code: 'no_roles' });

    const creator = await em.getRepository(Creator).findOneBy({ id: project.creatorId });
    if (!creator?.stripeReady) reasons.push({ code: 'stripe_not_ready' });
    if (!creator?.slug) reasons.push({ code: 'creator_slug_missing' });
    if (creator?.restrictedAt) reasons.push({ code: 'creator_restricted' });

    // The partial unique index is the final guard; this gives a friendly reason.
    const other = await em.getRepository(Project).findOne({
      select: { id: true },
      where: {
        creatorId: project.creatorId,
        id: Not(project.id),
        status: In([...ACTIVE_PROJECT_STATUSES]),
      },
    });
    if (other) reasons.push({ code: 'other_active_project', projectId: other.id });
    return reasons;
  }

  private async transition(
    projectId: string,
    action: LifecycleAction,
    apply: (em: EntityManager, project: Project) => Promise<boolean>,
  ): Promise<TransitionResult> {
    return this.dataSource.transaction(async (em) => {
      const project = await em
        .getRepository(Project)
        .createQueryBuilder('project')
        .setLock('pessimistic_write')
        .where('project.id = :projectId', { projectId })
        .getOne();
      if (!project) {
        // Deleting an already deleted draft is a no-op, like every other transition.
        if (action === 'deleteDraft') {
          const deleted = await em
            .getRepository(Project)
            .findOne({ where: { id: projectId }, withDeleted: true });
          if (deleted?.deletedAt) return { project: deleted, changed: false };
        }
        throw new NotFoundException('Project not found');
      }
      const changed = await apply(em, project);
      return { project, changed };
    });
  }

  private assertFrom(action: LifecycleAction, project: Project, allowed: ProjectStatus[]) {
    if (!allowed.includes(project.status)) throw new InvalidTransitionError(action, project.status);
  }

  private event(
    em: EntityManager,
    type: ProjectEvent,
    project: Project,
    trigger: TransitionTrigger,
    extra: Record<string, unknown> = {},
  ) {
    return recordEvent(em, type, 'project', project.id, {
      projectId: project.id,
      creatorId: project.creatorId,
      trigger,
      ...extra,
    });
  }
}

/** Entity column to the field name the editor API uses. */
const API_FIELD: Partial<Record<string, string>> = { releaseEstimateCurrent: 'releaseEstimate' };
