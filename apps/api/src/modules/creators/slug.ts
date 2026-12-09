import { randomBytes } from 'node:crypto';

/**
 * Public creator slugs (`/{slug}/{projectId}/...`). Registration gives every
 * creator one, derived from the display name, so fan links never have an
 * empty segment; profile setup (C06) can change it later.
 */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/** First path segments the web app and API use for their own pages. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'about',
  'admin',
  'api',
  'app',
  'assets',
  'auth',
  'cast',
  'checkout',
  'creator',
  'creators',
  'dashboard',
  'help',
  'login',
  'logout',
  'order',
  'orders',
  'privacy',
  'register',
  'settings',
  'signup',
  'static',
  'studio',
  'support',
  'terms',
]);

/** A valid slug base from a display name: "Zoë O'Neil" -> "zoe-oneil". */
export function slugBase(displayName: string): string {
  let base = displayName
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '');
  if (base.length < 3) base = base ? `${base}-creator` : 'creator';
  return base;
}

/** The base, or the base plus a short random suffix, as candidates in order. */
export function slugCandidates(displayName: string, tries = 5): string[] {
  const base = slugBase(displayName);
  const out = RESERVED_SLUGS.has(base) ? [] : [base];
  while (out.length < tries) out.push(`${base}-${randomBytes(3).toString('hex')}`);
  return out;
}
