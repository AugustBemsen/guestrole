/** A role in Studio's roles list (C13, GR-19). Money is integer cents. */
export interface RoleSummary {
  id: string;
  projectId: string;
  name: string;
  typeLabel: string | null;
  description: string | null;
  promisedAppearance: string | null;
  priceCents: number;
  currency: string;
  totalSpots: number;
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
  priceCents?: number;
  /** Draft or unsold roles only; live roles grow with useAddRoleSpots. */
  totalSpots?: number;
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
  | 'spots_have_history';
