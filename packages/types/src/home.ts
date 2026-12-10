import type { ProjectStatus } from './projects';

/** C07 variant (GR-10). Released and cancelled projects are not on Home (they live in C09). */
export type HomeVariant = 'empty' | 'draft' | 'casting_open' | 'sold_out' | 'in_production';

/** Actions C07 offers for the variant. Show the ones whose screens are not built yet as disabled. */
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

export interface HomeRoleStat {
  roleId: string;
  name: string;
  /** Paid orders (refunds and duplicates awaiting refund excluded). */
  sold: number;
  totalSpots: number;
}

/** `GET /creators/me/home`. */
export interface CreatorHome {
  variant: HomeVariant;
  actions: HomeAction[];
  stripeReady: boolean;
  /** Server clock, for the closing countdown. */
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
  /** CM01 share modal, once the project is public. Copy `url`; use `navigator.share` when available. */
  share: null | { path: string; url: string; title: string; artworkUrl: string | null };
  stats: null | {
    roles: HomeRoleStat[];
    paidOrders: number;
    /** Integer minor units of `currency`. */
    grossCents: number;
    currency: string;
    /** Paid cast members whose materials are incomplete or need a replacement. */
    outstandingMaterials: number;
  };
}
