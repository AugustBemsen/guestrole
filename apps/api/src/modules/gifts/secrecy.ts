import { UnprocessableEntityException } from '@nestjs/common';
import type { MaterialSlot } from '@guestrole/shared';
import type { EntityManager } from 'typeorm';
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

/** Whole-word, case-insensitive: "Villain" matches "the villain!" but not "villainous". Names under 3 characters
 * are ignored (too likely to be an ordinary word). */
export function namesRole(text: string, roleName: string | null | undefined): boolean {
  const name = roleName?.trim();
  if (!name || name.length < 3) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
}

/**
 * Creator text that will reach mystery gift recipients (a replacement reason, a release estimate reason) must not
 * name their role: 422 `names_mystery_role`, so the creator rewords it before anything is sent (GR-31). Cast
 * updates use the creator's explicit mystery confirmation instead (GR-22), plus the send-time check.
 */
export function assertNoMysteryRoleNamed(
  texts: (string | null | undefined)[],
  roleNames: (string | null | undefined)[],
) {
  const text = texts.filter((t): t is string => !!t).join('\n');
  if (!text) return;
  if (roleNames.some((name) => namesRole(text, name))) {
    throw new UnprocessableEntityException({
      error: 'names_mystery_role',
      message: 'This text names a role a gift recipient must not know yet. Please reword it.',
    });
  }
}

/** Names (current and as sold) of the roles of claimed mystery gifts in a project. */
export async function mysteryRoleNames(em: EntityManager, projectId: string): Promise<string[]> {
  const rows: { current: string; sold: string | null }[] = await em.query(
    `SELECT DISTINCT r."name" AS "current", o."role_snapshot"->>'name' AS "sold"
       FROM "orders" o
       JOIN "roles" r ON r."id" = o."role_id"
       JOIN "gifts" g ON g."order_id" = o."id"
      WHERE r."project_id" = $1 AND o."is_gift" = true AND o."payment_status" = 'paid'
        AND g."claim_status" = 'claimed'`,
    [projectId],
  );
  return rows.flatMap((r) => [r.current, r.sold ?? r.current]);
}
