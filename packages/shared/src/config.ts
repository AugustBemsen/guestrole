/**
 * Product defaults. Where a ticket names an open question (Q1 to Q19 or a P0
 * item), the stated default lives here so it can change in one place.
 */

/** Minimum role price, in cents (USD). */
export const MIN_ROLE_PRICE_CENTS = 500;

/** Platform commission as a fraction of gross. Computed server side only. */
export const COMMISSION_RATE = 0.1;

/** Default currency for prices and orders (ISO 4217, lowercase as Stripe uses it). */
export const DEFAULT_CURRENCY = 'usd';

/**
 * Required before a draft can be published (GR-5). Roles also need a price of
 * at least MIN_ROLE_PRICE_CENTS and at least one spot.
 */
export const PUBLISH_REQUIRED_PROJECT_FIELDS = [
  'type',
  'title',
  'description',
  'closesAt',
  'releaseEstimateCurrent',
] as const;

/** Upload rules for personal media (GR-12). Types are verified by magic bytes after upload. */
export const MEDIA_RULES = {
  photo: {
    mimes: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
    maxBytes: 15 * 1024 * 1024,
  },
  voice: {
    mimes: ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/vnd.wave'],
    maxBytes: 25 * 1024 * 1024,
  },
} as const;
export type MediaKind = keyof typeof MEDIA_RULES;

/** Signed URL lifetimes, in seconds. */
export const UPLOAD_URL_TTL_SECONDS = 10 * 60;
export const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;

/** Longest side of the private image preview, in pixels. */
export const MEDIA_PREVIEW_MAX_PX = 800;
