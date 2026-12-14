import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type MaterialSlot, ProjectStatus } from '@guestrole/shared';
import { DataSource } from 'typeorm';
import { CreatorSlugHistory } from '../creators/creator-slug-history.entity';
import { Creator, type CreatorLink } from '../creators/creator.entity';
import { SLUG_PATTERN } from '../creators/slug';
import { consentRequirements, slotsForRole } from '../participants/completeness';
import { Project, SHORT_ID_PATTERN } from '../projects/entities/project.entity';
import { Role } from '../roles/entities/role.entity';
import { PublicImagesService } from '../storage/public-images.service';
import { CASTING_CONFIG, type CastingConfig } from './casting.config';

/**
 * What F01 shows. `open` and `sold_out` are casting_open; a casting_open
 * project past its closing time reads as `in_production` until the deadline
 * job moves it (GR-5).
 */
export type CastingVariant = 'open' | 'sold_out' | 'in_production' | 'released' | 'cancelled';

export interface PublicCreator {
  /** The current slug. When it differs from the one in the URL (an old slug), replace the URL. */
  slug: string;
  displayName: string;
  bio: string | null;
  links: CreatorLink[];
  avatarUrl: string | null;
}

export interface PublicRoleCard {
  id: string;
  name: string;
  typeLabel: string | null;
  artworkUrl: string | null;
  priceCents: number;
  currency: string;
  totalSpots: number;
  /** Total minus sold minus reservations that have not expired. */
  spotsLeft: number;
  soldOut: boolean;
  /** Buy this role is shown: casting open and a spot left. */
  purchasable: boolean;
}

export interface PublicProjectCard {
  shortId: string;
  title: string;
  artworkUrl: string | null;
  variant: CastingVariant;
  closesAt: string | null;
  /** `YYYY-MM`. */
  releaseEstimate: string | null;
  releasedAt: string | null;
}

export interface PublicCastingPage {
  creator: PublicCreator;
  project: PublicProjectCard & {
    type: string | null;
    description: string | null;
    disclosures: { aiGeneration: true; modelTraining: boolean };
  };
  roles: PublicRoleCard[];
}

export interface PublicRolePage {
  creator: PublicCreator;
  project: PublicCastingPage['project'];
  role: PublicRoleCard & {
    description: string | null;
    promisedAppearance: string | null;
    /** Photos (and later voice) the fan provides: the selfie first, then the optional angles, then the creator's. */
    slots: MaterialSlot[];
    /** The consents the fan gives at F04, in display order, and the text version. */
    consent: { version: string | null; items: string[] };
    /** Gift this role is shown (GIFTS_ENABLED and purchasable). */
    giftable: boolean;
  };
}

export interface PublicCreatorPage {
  creator: PublicCreator;
  /** The casting_open or in_production project, if any. */
  currentProject: PublicProjectCard | null;
  released: PublicProjectCard[];
}

const VISIBLE: readonly ProjectStatus[] = [
  ProjectStatus.CastingOpen,
  ProjectStatus.InProduction,
  ProjectStatus.Released,
  ProjectStatus.Cancelled,
];
const RELEASED_LIMIT = 50;
const month = (date: string | null) => date?.slice(0, 7) ?? null;

/**
 * Public, read-only casting pages (GR-11: F01, F02, F03). No login. Selects
 * public columns only and never reads participants or orders, only spot
 * counts. Drafts, deleted rows and unknown slugs answer 404.
 */
@Injectable()
export class CastingService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly images: PublicImagesService,
    @Inject(CASTING_CONFIG) private readonly config: CastingConfig,
  ) {}

  /** F02. */
  async creatorPage(slug: string): Promise<PublicCreatorPage> {
    const creator = await this.creator(slug);
    const query = () =>
      this.db
        .getRepository(Project)
        .createQueryBuilder('p')
        .addSelect('p.artworkKey')
        .where('p.creatorId = :creatorId', { creatorId: creator.id });
    // At most one: a creator has one active project (unique index, GR-5).
    const current = await query()
      .andWhere('p.status IN (:...statuses)', {
        statuses: [ProjectStatus.CastingOpen, ProjectStatus.InProduction],
      })
      .getOne();
    const released = await query()
      .andWhere('p.status = :released', { released: ProjectStatus.Released })
      .orderBy('p.releasedAt', 'DESC')
      .limit(RELEASED_LIMIT)
      .getMany();
    return {
      creator: this.publicCreator(creator),
      currentProject: current
        ? this.card(current, await this.spotsLeftByProject(current.id))
        : null,
      released: released.map((p) => this.card(p, 0)),
    };
  }

  /** F01. */
  async castingPage(slug: string, shortId: string): Promise<PublicCastingPage> {
    const creator = await this.creator(slug);
    const project = await this.project(creator.id, shortId);
    const roles = await this.roleCards(project);
    const left = roles.reduce((n, r) => n + r.spotsLeft, 0);
    return {
      creator: this.publicCreator(creator),
      project: this.projectView(project, left),
      roles: roles.map((r) => r.card),
    };
  }

  /** F03. */
  async rolePage(slug: string, shortId: string, roleId: string): Promise<PublicRolePage> {
    const creator = await this.creator(slug);
    const project = await this.project(creator.id, shortId);
    const roles = await this.roleCards(project);
    const found = roles.find((r) => r.role.id === roleId);
    if (!found) throw notFound();
    const left = roles.reduce((n, r) => n + r.spotsLeft, 0);
    const slots = slotsForRole(found.role);
    const req = consentRequirements(slots, project.disclosures ?? {});
    const items = ['age_18_plus', 'likeness'];
    // Shown whenever the role asks for a recording; required when the recording is (or once one is given).
    if (req.voice || slots.some((s) => s.kind === 'voice')) items.push('voice');
    items.push('ai_disclosure');
    if (req.training) items.push('training');
    items.push('refund_policy');
    return {
      creator: this.publicCreator(creator),
      project: this.projectView(project, left),
      role: {
        ...found.card,
        description: found.role.description,
        promisedAppearance: found.role.promisedAppearance,
        slots,
        consent: { version: found.role.consentVersion, items },
        giftable: this.config.giftsEnabled && found.card.purchasable,
      },
    };
  }

  /** Current slug, or an old one (it keeps pointing at its creator, GR-7). */
  private async creator(rawSlug: string): Promise<Creator> {
    const slug = rawSlug.toLowerCase();
    if (!SLUG_PATTERN.test(slug)) throw notFound();
    const repo = this.db.getRepository(Creator);
    const query = () => repo.createQueryBuilder('c').addSelect('c.avatarKey');
    const current = await query().where('c.slug = :slug', { slug }).getOne();
    const old = current
      ? null
      : await this.db.getRepository(CreatorSlugHistory).findOneBy({ oldSlug: slug });
    const found =
      current ?? (old && (await query().where('c.id = :id', { id: old.creatorId }).getOne()));
    // A restricted creator's profile and casting pages are hidden (Nai, 11 Dec): the same 404 as no creator.
    if (!found?.slug || found.restrictedAt) throw notFound();
    return found;
  }

  private async project(creatorId: string, shortId: string): Promise<Project> {
    if (!SHORT_ID_PATTERN.test(shortId)) throw notFound();
    const project = await this.db
      .getRepository(Project)
      .createQueryBuilder('p')
      .addSelect('p.artworkKey')
      .where('p.shortId = :shortId', { shortId })
      .andWhere('p.creatorId = :creatorId', { creatorId })
      .andWhere('p.status IN (:...statuses)', { statuses: VISIBLE })
      .getOne();
    if (!project) throw notFound();
    return project;
  }

  private async roleCards(project: Project) {
    const roles = await this.db
      .getRepository(Role)
      .createQueryBuilder('r')
      .addSelect('r.artworkKey')
      .where('r.projectId = :projectId', { projectId: project.id })
      .orderBy('r.createdAt', 'ASC')
      .getMany();
    const left = await this.spotsLeft(roles.map((r) => r.id));
    const open = this.variant(project, 1) === 'open';
    return roles.map((role) => {
      const spotsLeft = left.get(role.id) ?? 0;
      const card: PublicRoleCard = {
        id: role.id,
        name: role.name,
        typeLabel: role.typeLabel,
        artworkUrl: this.images.url(role.artworkKey),
        priceCents: role.priceCents,
        currency: role.currency,
        totalSpots: role.totalSpots,
        spotsLeft,
        soldOut: spotsLeft === 0,
        purchasable: open && spotsLeft > 0,
      };
      return { role, card, spotsLeft };
    });
  }

  /** Available spots plus reservations whose hold has run out (the sweep frees them shortly). */
  private async spotsLeft(roleIds: string[]): Promise<Map<string, number>> {
    if (!roleIds.length) return new Map();
    const rows: { roleId: string; n: number }[] = await this.db.query(
      `SELECT "role_id" AS "roleId", count(*)::int AS n FROM "spots"
        WHERE "role_id" = ANY($1)
          AND ("state" = 'available' OR ("state" = 'reserved' AND "reserved_until" <= now()))
        GROUP BY "role_id"`,
      [roleIds],
    );
    return new Map(rows.map((r) => [r.roleId, r.n]));
  }

  private async spotsLeftByProject(projectId: string): Promise<number> {
    const roles = await this.db
      .getRepository(Role)
      .find({ where: { projectId }, select: { id: true } });
    const left = await this.spotsLeft(roles.map((r) => r.id));
    return [...left.values()].reduce((a, b) => a + b, 0);
  }

  private variant(project: Project, spotsLeft: number): CastingVariant {
    switch (project.status) {
      case ProjectStatus.CastingOpen:
        if (project.closesAt && project.closesAt.getTime() <= Date.now()) return 'in_production';
        return spotsLeft > 0 ? 'open' : 'sold_out';
      case ProjectStatus.InProduction:
        return 'in_production';
      case ProjectStatus.Released:
        return 'released';
      default:
        return 'cancelled';
    }
  }

  private card(project: Project, spotsLeft: number): PublicProjectCard {
    return {
      shortId: project.shortId,
      title: project.title ?? '',
      artworkUrl: this.images.url(project.artworkKey),
      variant: this.variant(project, spotsLeft),
      closesAt: project.closesAt?.toISOString() ?? null,
      releaseEstimate: month(project.releaseEstimateCurrent),
      releasedAt: project.releasedAt?.toISOString() ?? null,
    };
  }

  private projectView(project: Project, spotsLeft: number): PublicCastingPage['project'] {
    return {
      ...this.card(project, spotsLeft),
      type: project.type,
      description: project.description,
      disclosures: {
        aiGeneration: true,
        modelTraining: project.disclosures?.modelTraining === true,
      },
    };
  }

  private publicCreator(creator: Creator): PublicCreator {
    return {
      slug: creator.slug!,
      displayName: creator.displayName,
      bio: creator.bio,
      links: creator.links,
      avatarUrl: this.images.url(creator.avatarKey),
    };
  }
}

function notFound() {
  return new NotFoundException({ error: 'not_found', message: 'This page does not exist.' });
}
