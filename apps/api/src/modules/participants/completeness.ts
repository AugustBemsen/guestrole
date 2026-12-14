import {
  MEDIA_RULES,
  type MaterialSlot,
  type MediaKind,
  STANDARD_PHOTO_SLOTS,
  VOICE_DEFAULT_MAX_SECONDS,
  VOICE_MAX_SECONDS_LIMIT,
  VOICE_PROMPT_MAX_LENGTH,
} from '@guestrole/shared';

/** A role-specific extra slot as stored in `roles.extras` (creator-defined, GR-11). */
interface StoredExtra {
  slot?: unknown;
  label?: unknown;
  kind?: unknown;
  required?: unknown;
  prompt?: unknown;
  maxSeconds?: unknown;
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
    const slot: MaterialSlot = {
      slot: e.slot,
      label: typeof e.label === 'string' ? e.label : e.slot,
      kind: e.kind,
      required: e.required !== false,
    };
    if (e.kind === 'voice') {
      // Stored settings are re-checked on read: an odd value falls back to the default, never no limit.
      slot.prompt =
        typeof e.prompt === 'string' && e.prompt
          ? e.prompt.slice(0, VOICE_PROMPT_MAX_LENGTH)
          : null;
      slot.maxSeconds =
        Number.isInteger(e.maxSeconds) &&
        (e.maxSeconds as number) >= 1 &&
        (e.maxSeconds as number) <= VOICE_MAX_SECONDS_LIMIT
          ? (e.maxSeconds as number)
          : VOICE_DEFAULT_MAX_SECONDS;
    }
    extras.push(slot);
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
  // An optional voice recording still needs voice consent once the fan adds one (GR-38).
  const voiceGiven = input.slots.some((s) => s.kind === 'voice' && filled.has(s.slot));
  const requirements = voiceGiven ? { ...input.requirements, voice: true } : input.requirements;
  const missing = input.consent ? missingConsents(input.consent, requirements) : ['consent'];
  return {
    complete: missingSlots.length === 0 && missing.length === 0,
    missingSlots,
    missingConsents: missing,
  };
}
