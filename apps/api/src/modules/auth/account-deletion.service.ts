import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Creator } from '../creators/creator.entity';
import { EMAIL_CONFIG, type EmailConfig } from '../emails/email.config';
import { EmailService } from '../emails/email.service';
import { User } from '../users/entities/user.entity';

export type DeletionBlocker = 'active_project' | 'refunds_in_progress' | 'open_disputes';

export interface DeletionStatus {
  /** Empty when the creator may ask. */
  blockers: DeletionBlocker[];
  requestedAt: string | null;
}

/**
 * C11 account deletion request (GR-26, Q11 default). Blocked while a project
 * is live (casting open or in production), a refund is in progress or a
 * dispute is open: the creator still owes fans something. Otherwise support
 * is emailed (A-DEL) and deletes the account by hand; drafts go with it.
 */
@Injectable()
export class AccountDeletionService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly emails: EmailService,
    @Inject(EMAIL_CONFIG) private readonly emailConfig: EmailConfig,
  ) {}

  async status(userId: string, creatorId: string): Promise<DeletionStatus> {
    const user = await this.db.getRepository(User).findOneByOrFail({ id: userId });
    return {
      blockers: await this.blockers(creatorId),
      requestedAt: user.deletionRequestedAt?.toISOString() ?? null,
    };
  }

  async request(userId: string, creatorId: string): Promise<DeletionStatus> {
    const blockers = await this.blockers(creatorId);
    if (blockers.length) {
      throw new ConflictException({
        error: 'deletion_blocked',
        blockers,
        message: 'Finish or cancel your live project and let refunds and disputes settle first.',
      });
    }
    const users = this.db.getRepository(User);
    await users
      .createQueryBuilder()
      .update(User)
      .set({ deletionRequestedAt: () => 'now()' })
      .where('id = :userId AND deletion_requested_at IS NULL', { userId })
      .execute();
    const user = await users.findOneByOrFail({ id: userId });
    const creator = await this.db.getRepository(Creator).findOneByOrFail({ id: creatorId });
    await this.emails.send({
      template: 'A-DEL',
      to: this.emailConfig.supportEmail,
      idempotencyKey: `user:${userId}:A-DEL:${user.deletionRequestedAt!.toISOString()}`,
      data: {
        creatorId,
        displayName: creator.displayName,
        accountEmail: user.email,
        requestedAt: user.deletionRequestedAt!.toISOString().slice(0, 10),
      },
    });
    return { blockers: [], requestedAt: user.deletionRequestedAt!.toISOString() };
  }

  private async blockers(creatorId: string): Promise<DeletionBlocker[]> {
    const [row]: { active: boolean; refunds: boolean; disputes: boolean }[] = await this.db.query(
      `SELECT
         EXISTS (SELECT 1 FROM "projects" p WHERE p."creator_id" = $1 AND p."deleted_at" IS NULL
                   AND p."status" IN ('casting_open', 'in_production')) AS "active",
         EXISTS (SELECT 1 FROM "refunds" rf JOIN "orders" o ON o."id" = rf."order_id"
                   JOIN "roles" r ON r."id" = o."role_id" JOIN "projects" p ON p."id" = r."project_id"
                  WHERE p."creator_id" = $1 AND rf."status" IN ('pending', 'requested')) AS "refunds",
         EXISTS (SELECT 1 FROM "orders" o JOIN "roles" r ON r."id" = o."role_id"
                   JOIN "projects" p ON p."id" = r."project_id"
                  WHERE p."creator_id" = $1 AND o."payment_status" = 'disputed') AS "disputes"`,
      [creatorId],
    );
    const out: DeletionBlocker[] = [];
    if (row.active) out.push('active_project');
    if (row.refunds) out.push('refunds_in_progress');
    if (row.disputes) out.push('open_disputes');
    return out;
  }
}
