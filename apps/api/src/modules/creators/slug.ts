import { randomBytes } from 'node:crypto';

/**
 * Public creator slugs (`/{slug}`, `/{slug}/{projectId}/...`). Registration
 * gives every creator one from the display name, so fan links never have an
 * empty segment; profile setup (C06, GR-7) can change it.
 *
 * GR-7 rules: 3 to 30 characters, lowercase letters, digits and hyphens,
 * starts with a letter, does not end with a hyphen, not reserved.
 */
export const SLUG_PATTERN = /^[a-z][a-z0-9-]{1,28}[a-z0-9]$/;
export const SLUG_MAX_LENGTH = 30;

/** Reserved first path segments: the GR-7 list plus the web app's own routes. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  // GR-7 ticket
  'admin',
  'api',
  'login',
  'register',
  'terms',
  'privacy',
  'refunds',
  'guidelines',
  'support',
  'gift',
  'claim',
  'c',
  'f',
  'w',
  'www',
  'help',
  // routes the web app and API use
  'about',
  'app',
  'assets',
  'auth',
  'cast',
  'checkout',
  'creator',
  'creators',
  'dashboard',
  'logout',
  'order',
  'orders',
  'settings',
  'signup',
  'static',
  'studio',
]);

export type SlugProblem = 'invalid' | 'reserved';

/** Why a slug can't be used, or null if its format is fine (availability is checked separately). */
export function slugProblem(slug: string): SlugProblem | null {
  if (!SLUG_PATTERN.test(slug)) return 'invalid';
  if (RESERVED_SLUGS.has(slug)) return 'reserved';
  return null;
}

/** A valid slug base from a display name: "Zoë O'Neil" -> "zoe-oneil". */
export function slugBase(displayName: string, maxLength = SLUG_MAX_LENGTH): string {
  let base = displayName
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[-0-9]+/g, (m) => (/[0-9]/.test(m) ? `c${m.replace(/^-+/, '')}` : ''))
    .replace(/^-+|-+$/g, '');
  base = base.slice(0, maxLength).replace(/-+$/g, '');
  if (base.length < 3) base = base ? `${base}-creator`.slice(0, maxLength) : 'creator';
  return base;
}

/** The base, or the base plus a short random suffix, as candidates in order. Always valid. */
export function slugCandidates(displayName: string, tries = 5): string[] {
  const base = slugBase(displayName);
  const out = slugProblem(base) ? [] : [base];
  const short = slugBase(displayName, SLUG_MAX_LENGTH - 7);
  while (out.length < tries) out.push(`${short}-${randomBytes(3).toString('hex')}`);
  return out;
}

/**
 * Public role page `/{slug}/{projectShortId}/roles/{roleId}` (F03, GR-11). Throws without a
 * slug rather than emit `//{projectId}/...`, which browsers read as a link to
 * another host. Publishing requires a slug, so this only fires on bad data.
 */
export function rolePagePath(slug: string | null, projectShortId: string, roleId: string): string {
  if (!slug || !SLUG_PATTERN.test(slug)) throw new Error('Creator has no valid public slug');
  return `/${slug}/${projectShortId}/roles/${roleId}`;
}

/** Public casting page (F01, GR-11): `/{slug}/{projectShortId}`. */
export function castingPagePath(slug: string | null, projectShortId: string): string {
  if (!slug || !SLUG_PATTERN.test(slug)) throw new Error('Creator has no valid public slug');
  return `/${slug}/${projectShortId}`;
}
