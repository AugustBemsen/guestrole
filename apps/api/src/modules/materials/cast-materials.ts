import type { MaterialSlot } from '@guestrole/shared';
import type { EntityManager } from 'typeorm';
import { slotsForRole } from '../participants/completeness';

/** A cast member the creator may see (paid, consented, gift claimed), with their role and spot. */
export interface CastMemberRow {
  participantId: string;
  name: string | null;
  materialsStatus: string;
  orderId: string;
  isGift: boolean;
  roleId: string;
  roleName: string;
  roleExtras: unknown[];
  roleCreatedAt: Date;
  roleDeleted: boolean;
  spotNumber: number;
  openReplacement: boolean;
}

/** A file the creator may see: current version only. Keys stay server side. */
export interface CastMaterialRow {
  id: string;
  participantId: string;
  slot: string;
  mime: string;
  sizeBytes: number;
  version: number;
  replacementState: string | null;
  newForCreator: boolean;
  verifiedAt: Date;
  objectKey: string;
  previewKey: string | null;
  /** Voice recordings (GR-38): length in milliseconds. */
  durationMs: number | null;
}

/**
 * The creator's cast for a project (GR-20). Every visibility rule is in this
 * query, never in the client: the creator's own project, a paid order that is
 * not being refunded, recorded consent, and for a gift a claimed one whose
 * recipient has submitted at least once (GR-30; a later replacement request
 * keeps them listed). A cancelled project's cast is not returned at
 * all (GR-24).
 */
export async function castMembers(
  em: EntityManager,
  creatorId: string,
  projectId: string,
  roleId?: string,
): Promise<CastMemberRow[]> {
  return em.query(
    `SELECT p."id" AS "participantId", p."name", p."materials_status" AS "materialsStatus",
            o."id" AS "orderId", o."is_gift" AS "isGift",
            r."id" AS "roleId", r."name" AS "roleName", r."extras" AS "roleExtras",
            r."created_at" AS "roleCreatedAt", (r."deleted_at" IS NOT NULL) AS "roleDeleted",
            s."spot_number" AS "spotNumber",
            EXISTS (SELECT 1 FROM "replacement_requests" rr
                     WHERE rr."participant_id" = p."id" AND rr."status" = 'open') AS "openReplacement"
       FROM "participants" p
       JOIN "orders" o ON o."id" = p."order_id"
       JOIN "roles" r ON r."id" = o."role_id"
       JOIN "projects" pr ON pr."id" = r."project_id"
       JOIN "spots" s ON s."id" = o."spot_id"
       LEFT JOIN "gifts" g ON g."order_id" = o."id"
      WHERE pr."id" = $1 AND pr."creator_id" = $2 AND pr."status" <> 'cancelled' AND pr."deleted_at" IS NULL
        AND ($3::uuid IS NULL OR r."id" = $3::uuid)
        AND o."payment_status" = 'paid' AND o."needs_refund" = false
        AND p."consent_id" IS NOT NULL
        AND (o."is_gift" = false OR (g."claim_status" = 'claimed' AND p."materials_status" <> 'incomplete'))
      ORDER BY r."created_at", r."id", s."spot_number"`,
    [projectId, creatorId, roleId ?? null],
  );
}

/** Current, verified, available files of these cast members (superseded, deleted and revoked ones never). */
export async function castMaterials(
  em: EntityManager,
  participantIds: string[],
): Promise<CastMaterialRow[]> {
  if (!participantIds.length) return [];
  return em.query(
    `SELECT m."id", m."participant_id" AS "participantId", m."slot", m."mime", m."size_bytes" AS "sizeBytes",
            m."version", m."replacement_state" AS "replacementState", m."new_for_creator" AS "newForCreator",
            m."verified_at" AS "verifiedAt", m."object_key" AS "objectKey", m."preview_key" AS "previewKey",
            m."duration_ms" AS "durationMs"
       FROM "materials" m
       JOIN "participants" p ON p."id" = m."participant_id"
       LEFT JOIN "consents" c ON c."id" = p."consent_id"
      WHERE m."participant_id" = ANY($1::uuid[]) AND m."verified_at" IS NOT NULL
        AND m."deleted_at" IS NULL AND m."access_state" = 'available'
        -- A voice recording only with voice consent (GR-38), whatever path it came in by.
        AND (m."mime" NOT LIKE 'audio/%' OR (c."scopes"->>'voice')::boolean IS TRUE)
      ORDER BY m."participant_id", m."slot", m."version" DESC`,
    [participantIds],
  );
}

export function slotsOf(member: Pick<CastMemberRow, 'roleExtras'>): MaterialSlot[] {
  return slotsForRole({ extras: member.roleExtras ?? [] });
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/vnd.wave': 'wav',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
};

/** `villain`, from any role name: lowercase ASCII words joined by dashes, never empty. */
export function fileSlug(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug || 'role';
}

/** `{role}-{spot}-{slot}-v{version}.{ext}` (GR-20), for example `villain-2-photo_selfie-v3.jpg`. */
export function materialFileName(
  roleName: string,
  spotNumber: number,
  m: Pick<CastMaterialRow, 'slot' | 'version' | 'mime'>,
): string {
  const ext = EXTENSIONS[m.mime] ?? m.mime.split('/')[1]?.replace(/[^a-z0-9]/g, '') ?? 'bin';
  return `${fileSlug(roleName)}-${spotNumber}-${m.slot}-v${m.version}.${ext}`;
}

/** First name only: Studio never shows a cast member's full name or email. */
export function firstName(name: string | null): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
}
