/** A material slot the fan fills on F04 (GR-13). */
export interface MaterialSlot {
  slot: string;
  label: string;
  kind: 'photo' | 'voice';
  required: boolean;
  /** Voice slots (GR-38): what to say; null when the creator gave none. */
  prompt?: string | null;
  /** Voice slots (GR-38): longest recording accepted, in seconds. Record or upload mp3, m4a or wav (25 MB). */
  maxSeconds?: number;
}

export interface DraftSlot extends MaterialSlot {
  /** The current verified file in this slot, if any. */
  /** `scanning`: waiting for the malware scan (GR-39); it counts for completeness but nobody can open it yet. */
  material: { id: string; mime: string; version: number; scanning: boolean } | null;
  /** The last file uploaded here failed the malware scan and was deleted (GR-39): ask for it again. */
  rejected: boolean;
  // A voice file (GR-38) also needs voice consent, even in an optional slot: completeness lists `voice`.
}

export interface ConsentInput {
  age18Plus: boolean;
  likeness: boolean;
  aiDisclosure: boolean;
  /** Required only when `consentRequirements.training` is true. */
  training?: boolean;
  /** Required only when `consentRequirements.voice` is true. */
  voice?: boolean;
  /** Required only when `consentRequirements.refundPolicy` is true (false for a gift recipient). */
  refundPolicy?: boolean;
}

export interface Completeness {
  complete: boolean;
  missingSlots: string[];
  /** Codes: age_18_plus, likeness, voice, ai_disclosure, training, refund_policy, or consent (none yet). */
  missingConsents: string[];
}

/** `GET /api/participants/me`: the fan's draft, resumed by the httpOnly cookie. */
export interface ParticipantDraft {
  id: string;
  roleId: string;
  projectId: string;
  name: string | null;
  email: string | null;
  materialsStatus: 'incomplete' | 'submitted' | 'replacement_requested';
  orderId: string | null;
  slots: DraftSlot[];
  consentVersion: string;
  refundPolicyVersion: string;
  consentRequirements: { training: boolean; voice: boolean; refundPolicy: boolean };
  consent: (Required<ConsentInput> & { version: string; recordedAt: string }) | null;
  completeness: Completeness;
}

export interface CreateParticipantInput {
  roleId: string;
  name: string;
  email: string;
}

/** Presigned PUT for a direct-to-bucket upload (GR-12). */
export interface SignedUpload {
  url: string;
  headers: Record<string, string>;
  expiresAt: string;
}
