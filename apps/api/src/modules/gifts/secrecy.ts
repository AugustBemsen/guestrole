import type { MaterialSlot } from '@guestrole/shared';
import { slotsForRole, type ConsentRequirements } from '../participants/completeness';
import type { Role } from '../roles/entities/role.entity';

declare const recipientSafe: unique symbol;

/**
 * What a mystery gift recipient may know about their role before the video (GR-30, GR-31): the creator's
 * consent-safe summary and the materials they must provide. Never the name, artwork, description, promised
 * appearance, price or ID (the public role page URL contains the ID). The brand means only `recipientSafeRole`
 * can make one, so a page or email that takes this type cannot be handed a full role.
 */
export interface RecipientSafeRole {
  readonly [recipientSafe]: true;
  /** `roles.recipient_disclosure`: null when the creator wrote none. */
  disclosure: string | null;
  /** Slots to fill. Labels are creator text: Studio asks creators to keep them neutral on giftable roles. */
  slots: Pick<MaterialSlot, 'slot' | 'label' | 'kind' | 'required'>[];
}

export function recipientSafeRole(
  role: Pick<Role, 'recipientDisclosure' | 'extras'>,
): RecipientSafeRole {
  return {
    disclosure: role.recipientDisclosure,
    slots: slotsForRole(role).map(({ slot, label, kind, required }) => ({
      slot,
      label,
      kind,
      required,
    })),
  } as RecipientSafeRole;
}

/** The mystery role card on F08 (and the start of F04 gift variant). */
export interface MysteryCard {
  project: {
    title: string | null;
    artworkUrl: string | null;
    releaseEstimate: string | null;
    /** The project's AI and training disclosures: consent relevant, so always shown. */
    disclosures: { aiGeneration: boolean; modelTraining: boolean };
  };
  creator: { displayName: string };
  role: RecipientSafeRole;
  /** Which optional consent boxes become required (training, voice). */
  consentRequirements: ConsentRequirements;
}
