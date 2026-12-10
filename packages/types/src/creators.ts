import type { BaseRecord } from './common';

export interface CreatorLink {
  label: string;
  url: string;
}

/**
 * Public creator profile, `apps/api/src/modules/creators/creator.entity.ts`.
 * Private columns (login, avatar key, Stripe account) are never returned.
 */
export interface Creator extends BaseRecord {
  /** Unique, lowercase; null until profile setup (C06). */
  slug: string | null;
  displayName: string;
  bio: string | null;
  links: CreatorLink[];
  /** Stripe Connect onboarding finished; required to publish. */
  stripeReady: boolean;
}
