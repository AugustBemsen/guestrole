import type { LedgerTotals } from './earnings';
import type { AvatarUploadTicket } from './profile';
import type { RoleSummary } from './roles';

/** C08 project type keys; labels are UI copy. */
export type ProjectType = 'film' | 'series_episode' | 'music_video' | 'sketch' | 'other';

export type ProjectStatus = 'draft' | 'casting_open' | 'in_production' | 'released' | 'cancelled';

/** Editor field names, as `editableFields` and publish reasons use them. */
export type ProjectField =
  | 'type'
  | 'title'
  | 'description'
  | 'artwork'
  | 'previewUrl'
  | 'closesAt'
  | 'releaseEstimate'
  | 'disclosures';

/** The creator's own project, `GET /projects/:id` (GR-9, C08 and C15). */
export interface ProjectDetail {
  id: string;
  /** Public id in fan links, `/{slug}/{shortId}` (GR-11). */
  shortId: string;
  status: ProjectStatus;
  type: ProjectType | null;
  title: string | null;
  description: string | null;
  artworkUrl: string | null;
  previewUrl: string | null;
  /** ISO 8601, UTC. Show it in the creator's time zone. */
  closesAt: string | null;
  /** `YYYY-MM`. */
  releaseEstimate: string | null;
  /** The estimate at publish. */
  releaseEstimateOriginal: string | null;
  disclosures: { aiGeneration: true; modelTraining: boolean | null };
  publishedAt: string | null;
  closedAt: string | null;
  /** Set once the project is cancelled (GR-24). */
  cancelledAt: string | null;
  /**
   * Everything in a draft; description, artwork, releaseEstimate and closesAt (later only) once live; only
   * releaseEstimate in production (GR-27).
   */
  editableFields: ProjectField[];
  roles: RoleSummary[];
  createdAt: string;
  updatedAt: string;
}

/**
 * `POST /projects` and `PATCH /projects/:id` (autosave). Every field optional; `null` clears it on a draft.
 * Artwork has its own upload (useProjectArtworkUpload).
 */
export interface ProjectFieldsInput {
  type?: ProjectType | null;
  /** At most 80 characters. */
  title?: string | null;
  /** At most 2000 characters. */
  description?: string | null;
  /** Beta, refused while the preview video feature is off. */
  previewUrl?: string | null;
  /** ISO 8601 with an offset or `Z`. */
  closesAt?: string | null;
  /** `YYYY-MM`. Moving it on a live project emails the cast (P07). */
  releaseEstimate?: string | null;
  /**
   * Required (1 to 500 characters) when a live project's estimate moves: quoted to the cast in P07 and kept in
   * the estimate history (GR-36). 422 `invalid_field` (field `estimateChangeReason`) without it.
   */
  estimateChangeReason?: string | null;
  disclosures?: { modelTraining: boolean };
}

/** One reason publish would fail; show each inline next to its field or role. */
export type PublishBlocker =
  | { code: 'missing_field'; field: ProjectField | 'modelTraining' }
  | { code: 'invalid_field'; field: ProjectField }
  | { code: 'closes_at_in_past' }
  | { code: 'release_estimate_in_past' }
  | { code: 'release_before_close' }
  | { code: 'no_roles' }
  | { code: 'role_incomplete'; roleId: string; fields: string[] }
  /** Link to the Stripe Connect flow (useStripeOnboardingLink). */
  | { code: 'stripe_not_ready' }
  | { code: 'creator_restricted' }
  | { code: 'creator_slug_missing' }
  | { code: 'other_active_project'; projectId: string };

/** `GET /projects/:id/publish-check`, for the review section. Not a draft: `{ ready: false, reasons: [] }`. */
export interface PublishCheck {
  ready: boolean;
  reasons: PublishBlocker[];
}

/**
 * Project editor errors: 409 `other_active_project` (with `projectId`), `field_locked` (with `fields`),
 * `closes_at_shortened`, `project_not_editable`; 422 `invalid_field` (live date rules) and `PublishBlocked`
 * (with `reasons`); 400 `feature_disabled`; artwork 422 `not_your_upload`, `not_uploaded`, `file_type_mismatch`.
 * 422 `names_mystery_role`: the estimate change reason names a role a gift recipient must not know (GR-31).
 */
export type ProjectErrorCode =
  | 'other_active_project'
  | 'field_locked'
  | 'closes_at_shortened'
  | 'project_not_editable'
  | 'invalid_field'
  | 'PublishBlocked'
  | 'feature_disabled'
  | 'names_mystery_role';

/** Signed upload for a public image: PUT the file, then confirm with `key`. */
export type ImageUploadTicket = AvatarUploadTicket;

/** CM03 (GR-23): `GET /projects/:projectId/finish-casting`, what closing casting now means. */
export interface FinishCastingPreview {
  status: ProjectStatus;
  closesAt: string | null;
  /** Paid orders (no refund pending). */
  spotsSold: number;
  totalSpots: number;
  /** Fans on Stripe right now; their checkouts are cancelled and their spots freed at close. */
  pendingCheckouts: number;
  /** Paid gifts not claimed yet; they stay outstanding into production. */
  unclaimedGifts: number;
  /** Paid cast members whose materials are incomplete or need a replacement; kept into production. */
  incompleteMaterials: number;
}

/** CM05 (GR-24): `GET /projects/:projectId/cancel`, what cancelling means before the creator confirms. */
export interface CancelProjectPreview {
  status: ProjectStatus;
  /** What the creator types to confirm (compared ignoring case and extra spaces). */
  title: string;
  /** Paid orders that will be refunded, gifts included. */
  paidOrders: number;
  /** Of those, gift purchases: the buyer is refunded and a recipient who claimed is told. */
  gifts: number;
  /** Fans on Stripe right now; their checkouts are cancelled. */
  pendingCheckouts: number;
  /** Total to refund per currency, in minor units. */
  refundTotals: { currency: string; amountCents: number }[];
  /** `full`: fans get everything back and the platform absorbs the Stripe fee (Q9 default). */
  refundPolicy: 'full' | 'net_of_stripe_fee';
}

/** `POST /projects/:projectId/cancel`. */
export interface CancelProjectInput {
  confirmTitle: string;
}

/** CM04 Release (GR-25): who is emailed and what release closes. */
export interface ReleaseProjectPreview {
  status: 'draft' | 'casting_open' | 'in_production' | 'released' | 'cancelled';
  canRelease: boolean;
  /** Cast members who get P09 (paid, not refunding, gifts once claimed). */
  castCount: number;
  /** Of those, mystery gift recipients; their buyers get P10. */
  giftRecipients: number;
  /** Paid gifts never claimed: nobody is emailed for them at release. */
  unclaimedGifts: number;
  /** Open replacement requests; release closes them. */
  openReplacements: number;
  /** Warn when the release URL's host is not one of these (or a subdomain). */
  knownHosts: string[];
  reviewWindowDays: number;
}

/**
 * `POST /projects/:id/release`. `releaseUrl` must be https (422 `invalid_release_url`); `message` up to 1000
 * characters; `confirmAppearances` must be `true` (Q7 default). 409 `InvalidTransition` unless in production.
 */
export interface ReleaseProjectInput {
  releaseUrl: string;
  message?: string | null;
  confirmAppearances: true;
}

export interface ReleaseProjectResult {
  status: 'released';
  releaseUrl: string | null;
  releaseMessage: string | null;
  releasedAt: string | null;
  hostKnown: boolean;
  /** False when it was already released: nothing was sent again. */
  changed: boolean;
}

/** C09 Projects (GR-26): `GET /projects`, every project of the creator, newest first. */
export interface ProjectListItem {
  id: string;
  shortId: string;
  status: 'draft' | 'casting_open' | 'in_production' | 'released' | 'cancelled';
  title: string | null;
  artworkUrl: string | null;
  /** Released and cancelled projects can't be edited. */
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
    earnings: LedgerTotals[];
  };
}

/** CM06 (GR-36): `POST /projects/:id/release-estimate`. */
export interface ReleaseEstimateChangeInput {
  /** `YYYY-MM`, different from the current estimate (422 `estimate_unchanged`), not in the past. */
  releaseEstimate: string;
  /** 1 to 500 characters, quoted to the cast in P07. Must not name a mystery role (422 `names_mystery_role`). */
  note: string;
}

/** One move of the release estimate, newest first in `GET /projects/:id/release-estimate/changes`. */
export interface ReleaseEstimateChange {
  id: string;
  /** `YYYY-MM`, null if the project had none. */
  from: string | null;
  /** `YYYY-MM`. */
  to: string;
  note: string;
  createdAt: string;
}
