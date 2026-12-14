import type { MaterialSlot } from './participants';

/** A role in Studio's roles list (C13, GR-19) and the editor (C08, GR-9). Money is integer cents (500 to 1,000,000). */
export interface RoleSummary {
  id: string;
  projectId: string;
  name: string;
  typeLabel: string | null;
  description: string | null;
  promisedAppearance: string | null;
  /** Shown to mystery gift recipients instead of the role (GR-30). Short, consent safe, no role name. */
  recipientDisclosure: string | null;
  priceCents: number;
  currency: string;
  totalSpots: number;
  artworkUrl: string | null;
  /** Creator-defined slots (GR-9). */
  extras: MaterialSlot[];
  /** Every slot a fan fills for this role: the standard photos (only the selfie required), then `extras`. */
  slots: MaterialSlot[];
  /** Fan consent text version, stamped on create and again at publish. */
  consentVersion: string | null;
  /** A paid order exists: read only except Add spots. */
  locked: boolean;
  spots: { sold: number; reserved: number; available: number };
  /** No paid order and no live checkout: every field can change, or it can be deleted. */
  editable: boolean;
}

export interface RoleInput {
  name?: string;
  typeLabel?: string | null;
  description?: string | null;
  promisedAppearance?: string | null;
  /** Up to 500 characters; empty clears it. Locked with the other fields once the role sells. */
  recipientDisclosure?: string | null;
  priceCents?: number;
  /** 1 to 500. Draft or unsold roles only; live roles grow with useAddRoleSpots. */
  totalSpots?: number;
  /** Replaces the extra slots. Keep `slot` on existing ones so uploads stay attached. */
  extras?: RoleExtraSlotInput[];
}

/** An extra material slot on a role. `voice` is refused while voice requirements are a beta feature. */
export interface RoleExtraSlotInput {
  slot?: string;
  label: string;
  kind: 'photo' | 'voice';
  required: boolean;
  /** Voice only (GR-38): what the fan should say, up to 300 characters. */
  prompt?: string | null;
  /** Voice only (GR-38): longest recording in seconds, 5 to 300 (default 60). */
  maxSeconds?: number;
}

export type CreateRoleInput = RoleInput & { name: string; priceCents: number; totalSpots: number };

/**
 * Role errors (409): `role_locked`, `role_reserved` (checkout in progress, retry in a few minutes),
 * `casting_closed`, `project_not_live` (add spots only while casting is open), `last_role`,
 * `spots_have_history`.
 */
export type RoleErrorCode =
  | 'role_locked'
  | 'role_reserved'
  | 'casting_closed'
  | 'project_not_live'
  | 'last_role'
  | 'spots_have_history'
  /** Add spots would pass 500. */
  | 'spots_limit'
  /** 400: a voice slot while voice is off. */
  | 'feature_disabled'
  /** 400: two extras share a slot key, or one reuses a standard slot. */
  | 'duplicate_slot'
  /** 400: a prompt or maxSeconds on a photo slot (GR-38). */
  | 'invalid_extra'
  /** 400: an existing slot key sent with the other kind (GR-38). */
  | 'slot_kind_changed';
