import { COMMISSION_BPS, MAX_ROLE_PRICE_CENTS, MAX_ROLE_SPOTS } from '@guestrole/shared';

export interface EarningsInput {
  roles: number;
  spotsPerRole: number;
  /** Average role price in cents. */
  avgPriceCents: number;
}

export interface EarningsEstimate {
  salesCents: number;
  commissionCents: number;
  earningsCents: number;
}

/** Most roles the calculator accepts. Only bounds the example, not a product rule. */
export const MAX_CALCULATOR_ROLES = 100;

/** Commission as a whole percentage for labels ("10%"). */
export const COMMISSION_PERCENT = COMMISSION_BPS / 100;

/**
 * The homepage estimate: every spot sells at the average price, GuestRole keeps
 * its commission, processing fees and adjustments are left out (the copy says so).
 * Integer cents throughout, rounded the same way as checkout.
 */
export function estimateEarnings(input: EarningsInput): EarningsEstimate {
  const roles = clampInt(input.roles, 0, MAX_CALCULATOR_ROLES);
  const spots = clampInt(input.spotsPerRole, 0, MAX_ROLE_SPOTS);
  const price = clampInt(input.avgPriceCents, 0, MAX_ROLE_PRICE_CENTS);
  const salesCents = roles * spots * price;
  const commissionCents = Math.round((salesCents * COMMISSION_BPS) / 10_000);
  return { salesCents, commissionCents, earningsCents: salesCents - commissionCents };
}

/** Whole dollars typed in the price box to cents; anything that is not a whole number is 0. */
export function dollarsToCents(text: string): number {
  const trimmed = text.trim();
  if (!/^\d{1,7}$/.test(trimmed)) return 0;
  return Number(trimmed) * 100;
}

/** "$1,000", or "$12.50" when there are cents. */
export function formatUsd(cents: number): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
