import type { ProjectStatus } from './projects';

/** C14 variants (GR-20): available (cast complete), outstanding (someone owes materials), empty (no paid cast). */
export type MaterialsVariant = 'available' | 'outstanding' | 'empty';

export interface MaterialFile {
  id: string;
  version: number;
  mime: string;
  sizeBytes: number;
  /** 5-minute signed thumbnail for photos with a preview; refetch the list for fresh ones. */
  previewUrl: string | null;
  /** Voice (GR-38): 5-minute signed URL for an <audio> player; null for photos. */
  playUrl: string | null;
  /** Voice (GR-38): length in milliseconds; null for photos. */
  durationMs: number | null;
  replacementState: string | null;
  /** Added or replaced after the cast member paid and not opened yet: show a New badge. */
  isNew: boolean;
  uploadedAt: string;
  /** `{role}-{spot}-{slot}-v{version}.{ext}`. */
  fileName: string;
}

export interface MaterialSlotEntry {
  slot: string;
  label: string;
  kind: 'photo' | 'voice';
  required: boolean;
  /** Null: show "Not provided" for an optional slot (only the selfie is required). */
  file: MaterialFile | null;
}

export interface CastMemberMaterials {
  participantId: string;
  /** First name only; Studio never shows full names or emails. */
  firstName: string | null;
  spotNumber: number;
  /** For example `Villain #2`. */
  label: string;
  isGift: boolean;
  materialsStatus: 'incomplete' | 'submitted' | 'replacement_requested';
  openReplacement: boolean;
  /** The open replacement request (CM02), if any. */
  replacement: {
    id: string;
    slots: string[];
    reason: string | null;
    expiresAt: string | null;
  } | null;
  /** Flag the card: incomplete materials or an open replacement request. */
  outstanding: boolean;
  hasNew: boolean;
  /** Selfie first, then the other slots in the role's order. */
  slots: MaterialSlotEntry[];
}

export interface RoleMaterials {
  roleId: string;
  name: string;
  deleted: boolean;
  members: CastMemberMaterials[];
}

/** `GET /projects/:projectId/materials`. 409 `project_cancelled` once cancelled. */
export interface ProjectMaterials {
  projectId: string;
  status: ProjectStatus;
  variant: MaterialsVariant;
  counts: { members: number; outstanding: number; files: number; new: number };
  roles: RoleMaterials[];
}

/** `GET /projects/:projectId/materials/:materialId/download`. */
export interface MaterialDownload {
  url: string;
  expiresAt: string;
}

export type MaterialExportStatus = 'pending' | 'building' | 'ready' | 'failed' | 'expired';

/** A materials ZIP. Poll `GET …/exports/:id` until `ready`; each read gives a fresh 15-minute link. */
export interface MaterialExport {
  id: string;
  projectId: string;
  /** Null for the whole project. */
  roleId: string | null;
  status: MaterialExportStatus;
  fileCount: number | null;
  sizeBytes: number | null;
  createdAt: string;
  readyAt: string | null;
  /** When the file is deleted (24 hours after it was built). */
  expiresAt: string | null;
  download: { url: string; expiresAt: string; fileName: string } | null;
}

export type ReplacementRequestStatus = 'open' | 'fulfilled' | 'cancelled' | 'expired';

/**
 * A replacement request (GR-21). The creator asks with `POST …/materials/cast/:participantId/replacements`
 * (`{ slots, reason }`, reason up to 500 characters). Errors: 409 `replacement_already_open`,
 * 409 `materials_locked`, 422 `unknown_slot`, 422 `names_mystery_role` (the reason names a gift recipient's role,
 * GR-31: reword it). The fan answers on `/cast/{token}?request={id}`.
 */
export interface ReplacementRequestView {
  id: string;
  /** `expired` once past `expiresAt` (7 days), even before the sweep job runs. */
  status: ReplacementRequestStatus;
  reason: string | null;
  slots: { slot: string; label: string; kind: string; required: boolean }[];
  createdAt: string;
  expiresAt: string | null;
  fulfilledAt: string | null;
}
