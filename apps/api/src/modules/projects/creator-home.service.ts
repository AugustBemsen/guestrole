import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ACTIVE_PROJECT_STATUSES, DEFAULT_CURRENCY, ProjectStatus } from '@guestrole/shared';
import { DataSource, In } from 'typeorm';
import { Creator } from '../creators/creator.entity';
import { castingPagePath } from '../creators/slug';
import { EmailService } from '../emails/email.service';
import { PublicImagesService } from '../storage/public-images.service';
import { Project } from './entities/project.entity';

export type HomeVariant = 'empty' | 'draft' | 'casting_open' | 'sold_out' | 'in_production';

/** What C07 offers in each variant (GR-10). The screen decides how to show actions whose tickets are not live yet. */
export type HomeAction =
  | 'create_project'
  | 'continue_editing'
  | 'publish'
  | 'delete_draft'
  | 'share'
  | 'edit'
  | 'roles'
  | 'materials'
  | 'cast_update'
  | 'finish_casting'
  | 'cancel'
  | 'release';

const ACTIONS: Record<HomeVariant, HomeAction[]> = {
  empty: ['create_project'],
  draft: ['continue_editing', 'publish', 'delete_draft'],
  casting_open: ['share', 'edit', 'roles', 'materials', 'cast_update', 'finish_casting', 'cancel'],
  sold_out: ['share', 'edit', 'roles', 'materials', 'cast_update', 'finish_casting', 'cancel'],
  in_production: ['materials', 'cast_update', 'release', 'cancel'],
};

export interface HomeRoleStat {
  roleId: string;
  name: string;
  /** Paid orders on the role (refunds and duplicates awaiting refund excluded). */
  sold: number;
  totalSpots: number;
}

export interface CreatorHome {
  variant: HomeVariant;
  actions: HomeAction[];
  stripeReady: boolean;
  /** For the countdown, so a wrong device clock doesn't skew it. */
  serverTime: string;
  project: null | {
    id: string;
    shortId: string;
    status: ProjectStatus;
    title: string | null;
    artworkUrl: string | null;
    closesAt: string | null;
    /** `YYYY-MM`. */
    releaseEstimate: string | null;
  };
  /** CM01, once the project is public: `/{slug}/{shortId}` and its full URL. */
  share: null | { path: string; url: string; title: string; artworkUrl: string | null };
  stats: null | {
    roles: HomeRoleStat[];
    paidOrders: number;
    /** Sum of paid orders, integer minor units. Reconciles with `orders` (status paid, no refund pending). */
    grossCents: number;
    currency: string;
    /** Paid cast members whose materials are incomplete or need a replacement. */
    outstandingMaterials: number;
  };
}

interface StatsRow {
  roles: HomeRoleStat[] | null;
  paid_orders: number;
  gross_cents: string;
  outstanding: number;
  sellable: number;
}

/**
 * C07 Home (GR-10): the creator's active project (draft, casting open or in
 * production; released and cancelled ones live in C09) with next actions and
 * stats from one query.
 */
@Injectable()
export class CreatorHomeService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly images: PublicImagesService,
    private readonly emails: EmailService,
  ) {}

  async home(creatorId: string): Promise<CreatorHome> {
    const creator = await this.db.getRepository(Creator).findOneByOrFail({ id: creatorId });
    const project = await this.db
      .getRepository(Project)
      .createQueryBuilder('p')
      .addSelect('p.artworkKey')
      .where('p.creatorId = :creatorId', { creatorId })
      .andWhere({ status: In([...ACTIVE_PROJECT_STATUSES]) })
      .getOne();
    const base = { stripeReady: creator.stripeReady, serverTime: new Date().toISOString() };
    if (!project) {
      return {
        ...base,
        variant: 'empty',
        actions: ACTIONS.empty,
        project: null,
        share: null,
        stats: null,
      };
    }

    const stats = await this.stats(project.id);
    const variant: HomeVariant =
      project.status === ProjectStatus.Draft
        ? 'draft'
        : project.status === ProjectStatus.InProduction
          ? 'in_production'
          : stats.sellable > 0
            ? 'casting_open'
            : 'sold_out';
    const artworkUrl = this.images.url(project.artworkKey);
    const path =
      project.status !== ProjectStatus.Draft && creator.slug
        ? castingPagePath(creator.slug, project.shortId)
        : null;
    return {
      ...base,
      variant,
      actions: ACTIONS[variant],
      project: {
        id: project.id,
        shortId: project.shortId,
        status: project.status,
        title: project.title,
        artworkUrl,
        closesAt: project.closesAt?.toISOString() ?? null,
        releaseEstimate: project.releaseEstimateCurrent?.slice(0, 7) ?? null,
      },
      share: path
        ? { path, url: this.emails.webUrl(path), title: project.title ?? '', artworkUrl }
        : null,
      stats: {
        roles: stats.roles ?? [],
        paidOrders: stats.paid_orders,
        grossCents: Number(stats.gross_cents),
        currency: DEFAULT_CURRENCY,
        outstandingMaterials: stats.outstanding,
      },
    };
  }

  /**
   * One query. Paid means `payment_status = 'paid'` and no refund pending
   * (a duplicate or late payment waiting for its refund is not income).
   * Orders on deleted roles still count, so totals match the orders table.
   */
  private async stats(projectId: string): Promise<StatsRow> {
    const [row]: StatsRow[] = await this.db.query(
      `WITH project_roles AS (
         SELECT "id", "name", "total_spots", "created_at", "deleted_at"
           FROM "roles" WHERE "project_id" = $1
       ),
       paid AS (
         SELECT o."id", o."role_id", o."gross_cents"
           FROM "orders" o
          WHERE o."role_id" IN (SELECT "id" FROM project_roles)
            AND o."payment_status" = 'paid' AND o."needs_refund" = false AND o."currency" = $2
       )
       SELECT
         (SELECT json_agg(json_build_object(
                   'roleId', r."id", 'name', r."name", 'totalSpots', r."total_spots",
                   'sold', (SELECT count(*) FROM paid WHERE paid."role_id" = r."id")::int
                 ) ORDER BY r."created_at")
            FROM project_roles r WHERE r."deleted_at" IS NULL) AS roles,
         (SELECT count(*) FROM paid)::int AS paid_orders,
         (SELECT coalesce(sum("gross_cents"), 0) FROM paid)::bigint AS gross_cents,
         (SELECT count(*) FROM "participants" pa
            JOIN paid ON paid."id" = pa."order_id"
           WHERE pa."materials_status" <> 'submitted')::int AS outstanding,
         (SELECT count(*) FROM "spots" s
            JOIN project_roles r ON r."id" = s."role_id" AND r."deleted_at" IS NULL
           WHERE s."state" IN ('available', 'reserved'))::int AS sellable`,
      [projectId, DEFAULT_CURRENCY],
    );
    return row;
  }
}
