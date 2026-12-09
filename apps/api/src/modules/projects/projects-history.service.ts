import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ProjectStatus } from '@guestrole/shared';
import { DataSource } from 'typeorm';
import type { LedgerTotals } from '../earnings/ledger';
import { EarningsService } from '../earnings/earnings.service';
import { PublicImagesService } from '../storage/public-images.service';

/** A project in C09, newest first. Released and cancelled ones are read only. */
export interface ProjectListItem {
  id: string;
  shortId: string;
  status: ProjectStatus;
  title: string | null;
  artworkUrl: string | null;
  readOnly: boolean;
  createdAt: string;
  publishedAt: string | null;
  closedAt: string | null;
  releasedAt: string | null;
  cancelledAt: string | null;
  releaseUrl: string | null;
  stats: {
    roles: number;
    totalSpots: number;
    /** Paid spots (late payments excluded). */
    spotsSold: number;
    /** Ledger totals per currency (GR-26). */
    earnings: LedgerTotals[];
  };
}

/** C09 Projects (GR-26): every project of the creator with status and summary stats. */
@Injectable()
export class ProjectsHistoryService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly earnings: EarningsService,
    private readonly images: PublicImagesService,
  ) {}

  async list(creatorId: string): Promise<ProjectListItem[]> {
    const rows: {
      id: string;
      shortId: string;
      status: ProjectStatus;
      title: string | null;
      artworkKey: string | null;
      createdAt: Date;
      publishedAt: Date | null;
      closedAt: Date | null;
      releasedAt: Date | null;
      cancelledAt: Date | null;
      releaseUrl: string | null;
      roles: number;
      totalSpots: number;
      spotsSold: number;
    }[] = await this.db.query(
      `SELECT p."id", p."short_id" AS "shortId", p."status", p."title", p."artwork_key" AS "artworkKey",
              p."created_at" AS "createdAt", p."published_at" AS "publishedAt", p."closed_at" AS "closedAt",
              p."released_at" AS "releasedAt", p."cancelled_at" AS "cancelledAt", p."release_url" AS "releaseUrl",
              (SELECT count(*)::int FROM "roles" r WHERE r."project_id" = p."id" AND r."deleted_at" IS NULL) AS "roles",
              (SELECT COALESCE(sum(r."total_spots"), 0)::int FROM "roles" r
                WHERE r."project_id" = p."id" AND r."deleted_at" IS NULL) AS "totalSpots",
              (SELECT count(*)::int FROM "orders" o JOIN "roles" r ON r."id" = o."role_id"
                WHERE r."project_id" = p."id" AND o."payment_status" = 'paid' AND o."needs_refund" = false) AS "spotsSold"
         FROM "projects" p
        WHERE p."creator_id" = $1 AND p."deleted_at" IS NULL
        ORDER BY p."created_at" DESC`,
      [creatorId],
    );
    const items: ProjectListItem[] = [];
    for (const r of rows) {
      items.push({
        id: r.id,
        shortId: r.shortId,
        status: r.status,
        title: r.title,
        artworkUrl: this.images.url(r.artworkKey),
        readOnly: r.status === ProjectStatus.Released || r.status === ProjectStatus.Cancelled,
        createdAt: new Date(r.createdAt).toISOString(),
        publishedAt: iso(r.publishedAt),
        closedAt: iso(r.closedAt),
        releasedAt: iso(r.releasedAt),
        cancelledAt: iso(r.cancelledAt),
        releaseUrl: r.status === ProjectStatus.Released ? r.releaseUrl : null,
        stats: {
          roles: r.roles,
          totalSpots: r.totalSpots,
          spotsSold: r.spotsSold,
          earnings: await this.earnings.projectTotals(this.db.manager, creatorId, r.id),
        },
      });
    }
    return items;
  }
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
