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
