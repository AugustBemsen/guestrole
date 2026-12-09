import type { CreatorLink } from './creators';
import type { MaterialSlot } from './participants';

/**
 * What F01 shows (GR-11). `open` and `sold_out` are casting open; a project past its closing time reads as
 * `in_production` (casting closed) right away.
 */
export type CastingVariant = 'open' | 'sold_out' | 'in_production' | 'released' | 'cancelled';

export interface PublicCreator {
  /** The current slug. If it differs from the URL (an old slug), replace the URL with it. */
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
  /** Show Buy this role: casting open and a spot left. */
  purchasable: boolean;
}

export interface PublicProjectCard {
  shortId: string;
  title: string;
  artworkUrl: string | null;
  variant: CastingVariant;
  /** ISO 8601, for the countdown. */
  closesAt: string | null;
  /** `YYYY-MM`. */
  releaseEstimate: string | null;
  releasedAt: string | null;
}

export interface PublicProject extends PublicProjectCard {
  type: string | null;
  description: string | null;
  disclosures: { aiGeneration: true; modelTraining: boolean };
}

/** F02 `/{slug}`: `GET /public/creators/:slug`. */
export interface PublicCreatorPage {
  creator: PublicCreator;
  /** The casting open or in production project, if any. */
  currentProject: PublicProjectCard | null;
  released: PublicProjectCard[];
}

/** F01 `/{slug}/{shortId}`: `GET /public/creators/:slug/projects/:shortId`. */
export interface PublicCastingPage {
  creator: PublicCreator;
  project: PublicProject;
  roles: PublicRoleCard[];
}

/** Consent keys in F04 display order. */
export type ConsentItem =
  'age_18_plus' | 'likeness' | 'voice' | 'ai_disclosure' | 'training' | 'refund_policy';

/** F03 `/{slug}/{shortId}/roles/{roleId}`: `GET /public/creators/:slug/projects/:shortId/roles/:roleId`. */
export interface PublicRolePage {
  creator: PublicCreator;
  project: PublicProject;
  role: PublicRoleCard & {
    description: string | null;
    promisedAppearance: string | null;
    /** What the fan provides: the selfie (required), the optional angles, then the creator's extra slots. */
    slots: MaterialSlot[];
    consent: { version: string | null; items: ConsentItem[] };
    /** Show Gift this role (gifting enabled and the role can be bought). */
    giftable: boolean;
  };
}
