import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { CANCELLATION_REFUND, ProjectStatus, RefundReason } from '@guestrole/shared';
import { DataSource } from 'typeorm';
import { refundAmount } from '../payments/refunds';
import { RefundsService } from '../payments/refunds.service';
import { StripeGateway } from '../stripe/stripe.gateway';
import { Project } from './entities/project.entity';
import { ProjectLifecycleService, type TransitionTrigger } from './project-lifecycle.service';

/** Refunds sent during the cancel request; the rest go with the refund job within a minute. */
const IMMEDIATE_REFUNDS = 10;

/** CM05: what cancelling means, shown before the creator types the title to confirm. */
export interface CancelProjectPreview {
  status: ProjectStatus;
  /** What the creator must type to confirm (compared ignoring case and extra spaces). */
  title: string;
  /** Paid orders that will be refunded, gifts included. */
  paidOrders: number;
  /** Of those, gift purchases (the buyer is refunded; a claimed recipient is told). */
  gifts: number;
  /** Fans on Stripe right now; their checkouts are cancelled. */
  pendingCheckouts: number;
  /** Total to refund per currency, in minor units. */
  refundTotals: { currency: string; amountCents: number }[];
  /** `full`: fans get everything back and the platform absorbs the Stripe fee. */
  refundPolicy: typeof CANCELLATION_REFUND;
}

/** Same title, ignoring case, surrounding and repeated spaces, and Unicode form. */
export function titlesMatch(typed: string, title: string): boolean {
  const norm = (s: string) =>
    s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
  return norm(typed).length > 0 && norm(typed) === norm(title);
}

/**
 * Cancel a live project (GR-24): the lifecycle transition (checkouts released,
 * refunds owed and materials revoked in its transaction), then after commit the
 * released Stripe sessions expired and the refunds sent. The refund job retries
 * anything that fails here. Idempotent: cancelling again changes nothing.
 */
@Injectable()
export class ProjectCancelService {
  private readonly logger = new Logger(ProjectCancelService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly lifecycle: ProjectLifecycleService,
    private readonly stripe: StripeGateway,
    private readonly refunds: RefundsService,
  ) {}

  async preview(creatorId: string, projectId: string): Promise<CancelProjectPreview> {
    const project = await this.owned(creatorId, projectId);
    const paid: {
      grossCents: number;
      refundedCents: number;
      stripeFeeCents: number | null;
      currency: string;
      isGift: boolean;
    }[] = await this.db.query(
      `SELECT o."gross_cents" AS "grossCents", o."refunded_cents" AS "refundedCents",
              o."stripe_fee_cents" AS "stripeFeeCents", o."currency", o."is_gift" AS "isGift"
         FROM "orders" o JOIN "roles" r ON r."id" = o."role_id"
        WHERE r."project_id" = $1 AND o."payment_status" = 'paid' AND o."needs_refund" = false`,
      [project.id],
    );
    const [{ pending }] = await this.db.query(
      `SELECT count(*)::int AS "pending" FROM "orders" o JOIN "roles" r ON r."id" = o."role_id"
        WHERE r."project_id" = $1 AND o."payment_status" = 'pending'`,
      [project.id],
    );
    const totals = new Map<string, number>();
    for (const order of paid) {
      const amount = refundAmount(order, RefundReason.ProjectCancelled);
      totals.set(order.currency, (totals.get(order.currency) ?? 0) + amount);
    }
    return {
      status: project.status,
      title: project.title ?? '',
      paidOrders: paid.length,
      gifts: paid.filter((o) => o.isGift).length,
      pendingCheckouts: pending,
      refundTotals: [...totals].map(([currency, amountCents]) => ({ currency, amountCents })),
      refundPolicy: CANCELLATION_REFUND,
    };
  }

  /** CM05 confirm: the creator typed the project title. */
  async cancelByCreator(creatorId: string, projectId: string, confirmTitle: string) {
    const project = await this.owned(creatorId, projectId);
    if (project.status === ProjectStatus.Draft) {
      throw new ConflictException({
        error: 'project_is_draft',
        message: 'A draft is deleted, not cancelled.',
      });
    }
    // Cancelling again is a no-op, whatever was typed.
    if (
      project.status !== ProjectStatus.Cancelled &&
      !titlesMatch(confirmTitle, project.title ?? '')
    ) {
      throw new UnprocessableEntityException({
        error: 'title_mismatch',
        message: 'Type the project title to confirm.',
      });
    }
    return this.cancel(projectId, 'creator');
  }

  async cancel(projectId: string, trigger: TransitionTrigger) {
    const result = await this.lifecycle.cancel(projectId, trigger);
    for (const sessionId of result.releasedSessionIds ?? []) {
      // Best effort: if a payment still completes, the webhook refunds it (casting is closed).
      await this.stripe.expireCheckoutSession(sessionId).catch((err: Error) => {
        this.logger.warn(
          `Could not expire a Stripe session at cancel of ${projectId}: ${err.message}`,
        );
      });
    }
    if (result.refundOrderIds?.length) {
      // Start the first few now so most fans hear at once; the refund job sends the rest and retries failures.
      await this.refunds
        .processDue({ orderIds: result.refundOrderIds, limit: IMMEDIATE_REFUNDS })
        .catch((err: Error) =>
          this.logger.error(`ALERT refunds for cancelled ${projectId} not started: ${err.message}`),
        );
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
