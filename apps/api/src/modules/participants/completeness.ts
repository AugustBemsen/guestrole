import {
  MEDIA_RULES,
  type MaterialSlot,
  type MediaKind,
  STANDARD_PHOTO_SLOTS,
} from '@guestrole/shared';

/** A role-specific extra slot as stored in `roles.extras` (creator-defined, GR-11). */
interface StoredExtra {
  slot?: unknown;
  label?: unknown;
  kind?: unknown;
  required?: unknown;
}

const isKind = (k: unknown): k is MediaKind => typeof k === 'string' && k in MEDIA_RULES;

/** The standard photo slots (selfie required) plus the role's extra slots. Malformed extras are skipped. */
export function slotsForRole(role: { extras: unknown[] }): MaterialSlot[] {
  const extras: MaterialSlot[] = [];
  for (const raw of role.extras ?? []) {
    const e = raw as StoredExtra;
    if (typeof e?.slot !== 'string' || !/^[a-z0-9_]{1,40}$/.test(e.slot) || !isKind(e.kind))
      continue;
    if (STANDARD_PHOTO_SLOTS.some((s) => s.slot === e.slot)) continue;
    extras.push({
      slot: e.slot,
      label: typeof e.label === 'string' ? e.label : e.slot,
      kind: e.kind,
      required: e.required !== false,
    });
  }
  return [...STANDARD_PHOTO_SLOTS, ...extras];
}

export interface ConsentRequirements {
  /** Project disclosure says the footage may train a project-specific model. */
  training: boolean;
  /** The role asks for a voice recording. */
  voice: boolean;
  /** The participant pays, so accepts the refund policy. False for a gift recipient (the buyer paid, GR-30). */
  refundPolicy: boolean;
}

export function consentRequirements(
  slots: MaterialSlot[],
  disclosures: { modelTraining?: boolean },
  opts: { giftRecipient?: boolean } = {},
): ConsentRequirements {
  return {
    training: disclosures.modelTraining === true,
    voice: slots.some((s) => s.kind === 'voice' && s.required),
    refundPolicy: opts.giftRecipient !== true,
  };
}

export interface ConsentAnswers {
  age18Plus: boolean;
  likeness: boolean;
  aiDisclosure: boolean;
  training: boolean;
  voice: boolean;
  refundPolicy: boolean;
}

/** Consent checkboxes still unticked, in display order. */
export function missingConsents(answers: ConsentAnswers, req: ConsentRequirements): string[] {
  const missing: string[] = [];
  if (!answers.age18Plus) missing.push('age_18_plus');
  if (!answers.likeness) missing.push('likeness');
  if (req.voice && !answers.voice) missing.push('voice');
  if (!answers.aiDisclosure) missing.push('ai_disclosure');
  if (req.training && !answers.training) missing.push('training');
  if (req.refundPolicy && !answers.refundPolicy) missing.push('refund_policy');
  return missing;
}

export interface Completeness {
  complete: boolean;
  /** Required slots with no verified upload. */
  missingSlots: string[];
  /** Consent items still needed; `consent` alone means no consent recorded. */
  missingConsents: string[];
}

/** Checkout is allowed only when every required slot has a verified file and consent is complete. */
export function checkCompleteness(input: {
  slots: MaterialSlot[];
  filledSlots: Iterable<string>;
  consent: ConsentAnswers | null;
  requirements: ConsentRequirements;
}): Completeness {
  const filled = new Set(input.filledSlots);
  const missingSlots = input.slots
    .filter((s) => s.required && !filled.has(s.slot))
    .map((s) => s.slot);
  const missing = input.consent ? missingConsents(input.consent, input.requirements) : ['consent'];
  return {
    complete: missingSlots.length === 0 && missing.length === 0,
    missingSlots,
    missingConsents: missing,
  };
}
