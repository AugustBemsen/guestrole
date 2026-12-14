import { MaterialAccessState, PaymentStatus } from '@guestrole/shared';

/** Who is asking for a download. Built by the controller from the request, never from the body. */
export type MediaActor =
  | { kind: 'creator'; creatorId: string }
  | { kind: 'participant'; participantId: string }
  | { kind: 'admin'; userId: string };

/** The facts about a material that decide access, loaded in one query. */
export interface MaterialAccessFacts {
  participantId: string;
  projectCreatorId: string;
  orderPaymentStatus: PaymentStatus | null;
  hasConsent: boolean;
  accessState: MaterialAccessState;
  verified: boolean;
  deleted: boolean;
}

export type AccessDecision = { allowed: true } | { allowed: false; reason: string };

/**
 * GR-12 authorisation matrix, kept pure so it is unit tested on its own:
 * - nobody gets an unverified, deleted, unscanned or infected file (GR-39);
 * - admin: always;
 * - the participant (holding a valid token for this participant): their own files;
 * - the creator: only their own project's files, only once the order is paid,
 *   consent is recorded and the material is available.
 */
export function canDownload(actor: MediaActor, m: MaterialAccessFacts): AccessDecision {
  // Ownership first (GR-54): someone else's file must not reveal whether it is
  // deleted, unverified or unpaid. The service maps these two reasons to 404.
  if (actor.kind === 'participant' && actor.participantId !== m.participantId)
    return { allowed: false, reason: 'not_your_material' };
  if (actor.kind === 'creator' && actor.creatorId !== m.projectCreatorId)
    return { allowed: false, reason: 'not_your_project' };
  if (!m.verified || m.deleted || m.accessState === MaterialAccessState.Deleted) {
    return { allowed: false, reason: 'not_available' };
  }
  // Malware scan (GR-39): an unscanned or infected file is never served, to anyone. Fails closed.
  if (m.accessState === MaterialAccessState.PendingScan) {
    return { allowed: false, reason: 'scan_pending' };
  }
  if (m.accessState === MaterialAccessState.Infected) {
    return { allowed: false, reason: 'not_available' };
  }
  switch (actor.kind) {
    case 'admin':
    case 'participant':
      return { allowed: true };
    case 'creator':
      if (m.orderPaymentStatus !== PaymentStatus.Paid)
        return { allowed: false, reason: 'order_not_paid' };
      if (!m.hasConsent) return { allowed: false, reason: 'no_consent' };
      if (m.accessState !== MaterialAccessState.Available)
        return { allowed: false, reason: 'not_available' };
      return { allowed: true };
  }
}

/** Reasons that mean "not yours": answered as 404 so the file's existence is not leaked. */
export const FOREIGN_MATERIAL_REASONS: ReadonlySet<string> = new Set([
  'not_your_material',
  'not_your_project',
]);
