import type { ReplacementRequestView } from './materials';

/**
 * The fan's casting page behind the secure email link `/cast/{token}` (GR-53).
 * Fans have no accounts: the token in the URL is the only credential.
 */
export interface CastDetails {
  participant: { id: string; name: string | null };
  order: { ref: string; status: 'paid' | 'refunded' | 'disputed'; isGift: boolean };
  project: {
    id: string;
    title: string | null;
    status: 'casting_open' | 'in_production' | 'released' | 'cancelled' | 'draft';
    artworkUrl: string | null;
    releaseEstimate: string | null;
    /** Only once released. */
    releaseUrl: string | null;
    /** The creator's message at release (GR-25), once released. */
    releaseMessage: string | null;
    creator: { displayName: string; slug: string | null };
  };
  role: {
    id: string;
    name: string;
    typeLabel: string | null;
    /** Personal orders only; gift recipients get the mystery card (GR-31). */
    promisedAppearance: string | null;
  };
  spotNumber: number | null;
  /** Cast updates this fan received (GR-22); open media with `useCastUpdateMedia`. */
  updates: { id: string; body: string; sentAt: string; mediaKind: 'image' | 'clip' | null }[];
  /** Read only; withdrawing consent goes through support. */
  consent: { version: string; recordedAt: string } | null;
  supportEmail: string;
}

export interface CastMaterialSlot {
  slot: string;
  label: string;
  kind: string;
  required: boolean;
  material: {
    id: string;
    version: number;
    mime: string;
    /** 5-minute signed thumbnail URL; null when no preview exists (HEIC). */
    previewUrl: string | null;
  } | null;
}

export interface CastMaterials {
  /** Add or replace photos: casting open or in production, and the order is paid. */
  canChange: boolean;
  slots: CastMaterialSlot[];
  /** The creator's open replacement request (GR-21): highlight these slots. */
  replacement: ReplacementRequestView | null;
}

/**
 * Errors: 401 `link_invalid` (unknown, expired or revoked) and 410 `link_expired` (project ended
 * over 30 days ago): show "Send me a new link". 403 `not_cast`, 409 `materials_locked`,
 * 422 `unknown_slot` / `wrong_kind_for_slot` / `file_type_mismatch`. Replacements (GR-21):
 * 422 `slot_not_requested` (upload outside the request), 422 `replacement_incomplete` (submit with
 * `missing` slots), 409 `replacement_closed` (request no longer open).
 */
export type CastErrorCode =
  | 'link_invalid'
  | 'link_expired'
  | 'not_cast'
  | 'materials_locked'
  | 'unknown_slot'
  | 'wrong_kind_for_slot'
  | 'file_type_mismatch'
  | 'slot_not_requested'
  | 'replacement_incomplete'
  | 'replacement_closed';
