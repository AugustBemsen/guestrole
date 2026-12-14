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
  /**
   * For a mystery gift recipient everything here is null until the project is released (GR-30): the role is
   * the surprise. Show `gift.disclosure` instead.
   */
  role: {
    id: string | null;
    name: string | null;
    typeLabel: string | null;
    /** Personal orders only. */
    promisedAppearance: string | null;
  };
  /** Gift recipients only (GR-30): show F04 gift variant (consent, photos, submit) until `submitted`. */
  gift: {
    submitted: boolean;
    /** The buyer's name and note. */
    from: string | null;
    message: string | null;
    /** The creator's consent-safe summary of the role. */
    disclosure: string | null;
  } | null;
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
  /** Voice slots (GR-38): what to say and the longest recording accepted, in seconds. */
  prompt?: string | null;
  maxSeconds?: number;
  material: {
    id: string;
    version: number;
    mime: string;
    /** 5-minute signed thumbnail URL; null when no preview exists (HEIC) or the file is still being scanned. */
    previewUrl: string | null;
    /** Waiting for the malware scan (GR-39): show "Checking your file". */
    scanning: boolean;
  } | null;
  /** The last file uploaded here failed the malware scan and was deleted (GR-39): ask for it again. */
  rejected: boolean;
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
 * `missing` slots), 409 `replacement_closed` (request no longer open). Gift recipients (GR-30): 409
 * `already_submitted` (consent after submit), 422 `draft_incomplete` (submit with `completeness`),
 * 422 `consent_incomplete` (with `missing`), 409 `not_a_gift`.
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
  | 'replacement_closed'
  | 'not_a_gift'
  | 'already_submitted'
  | 'draft_incomplete'
  | 'consent_incomplete';
