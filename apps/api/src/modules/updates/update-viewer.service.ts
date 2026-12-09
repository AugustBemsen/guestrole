import {
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ActionTokenPurpose } from '@guestrole/shared';
import { DataSource } from 'typeorm';
import { ActionTokensService } from '../auth/action-tokens.service';
import { EMAIL_CONFIG, type EmailConfig } from '../emails/email.config';
import { UpdatesService } from './updates.service';

export interface UpdateMediaView {
  creator: string;
  project: string | null;
  body: string;
  sentAt: string | null;
  media: { kind: 'image' | 'clip'; mime: string; url: string; expiresAt: string };
  supportEmail: string;
}

/**
 * `/u/{token}` (GR-22): the private media of one cast update for one
 * recipient. The token (30 days) names the delivery. No role name or artwork:
 * the recipient may be a mystery gift. Access ends when the recipient leaves
 * the cast (refund, cancelled project).
 */
@Injectable()
export class UpdateViewerService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly tokens: ActionTokensService,
    private readonly updates: UpdatesService,
    @Inject(EMAIL_CONFIG) private readonly emailConfig: EmailConfig,
  ) {}

  async view(raw: string): Promise<UpdateMediaView> {
    const token = await this.tokens.verify(ActionTokenPurpose.UpdateMedia, raw);
    if (!token) {
      const known = await this.tokens.lookup(ActionTokenPurpose.UpdateMedia, raw);
      if (known) {
        throw new GoneException({
          error: 'link_expired',
          supportEmail: this.emailConfig.supportEmail,
        });
      }
      throw new UnauthorizedException({ error: 'link_invalid' });
    }
    const [row]: {
      updateId: string;
      body: string;
      sentAt: Date | null;
      projectTitle: string | null;
      creatorName: string;
      eligible: boolean;
    }[] = await this.db.query(
      `SELECT u."id" AS "updateId", u."body", u."sent_at" AS "sentAt", pr."title" AS "projectTitle",
              c."display_name" AS "creatorName",
              (o."payment_status" = 'paid' AND o."needs_refund" = false AND pr."status" <> 'cancelled'
                 AND pr."deleted_at" IS NULL) AS "eligible"
         FROM "update_deliveries" d
         JOIN "updates" u ON u."id" = d."update_id"
         JOIN "projects" pr ON pr."id" = u."project_id"
         JOIN "creators" c ON c."id" = pr."creator_id"
         JOIN "participants" p ON p."id" = d."participant_id"
         LEFT JOIN "orders" o ON o."id" = p."order_id"
        WHERE d."id" = $1 AND d."status" <> 'skipped'`,
      [token.subjectId],
    );
    if (!row?.eligible) throw new ForbiddenException({ error: 'not_cast' });
    return {
      creator: row.creatorName,
      project: row.projectTitle,
      body: row.body,
      sentAt: row.sentAt ? new Date(row.sentAt).toISOString() : null,
      media: await this.updates.signedMedia(row.updateId),
      supportEmail: this.emailConfig.supportEmail,
    };
  }
}
