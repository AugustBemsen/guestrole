import { RefundReason } from '@guestrole/shared';
import { describe, expect, it } from 'vitest';
import { titlesMatch } from '../projects/project-cancel.service';
import { refundAmount } from './refunds';
import { retryDelayMs } from './refunds.service';

describe('refundAmount', () => {
  const order = { grossCents: 2500, refundedCents: 0, stripeFeeCents: 103 };
  it('refunds everything paid by default (platform absorbs the Stripe fee, Q9 default)', () => {
    expect(refundAmount(order, RefundReason.ProjectCancelled)).toBe(2500);
    expect(refundAmount(order, RefundReason.LatePayment)).toBe(2500);
  });
  it('refunds only what is left after a partial refund', () => {
    expect(refundAmount({ ...order, refundedCents: 1000 }, RefundReason.ProjectCancelled)).toBe(
      1500,
    );
    expect(refundAmount({ ...order, refundedCents: 2500 }, RefundReason.ProjectCancelled)).toBe(0);
  });
});

describe('retryDelayMs', () => {
  it('backs off 1, 2, 4 … minutes, capped at an hour', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([60_000, 120_000, 240_000, 480_000]);
    expect(retryDelayMs(7)).toBe(3_600_000);
    expect(retryDelayMs(20)).toBe(3_600_000);
  });
});

describe('titlesMatch (CM05 confirmation)', () => {
  it.each([
    ['The Midnight Heist', 'The Midnight Heist', true],
    ['  the midnight   HEIST ', 'The Midnight Heist', true],
    ['Café', 'Café', true],
    ['The Midnight', 'The Midnight Heist', false],
    ['', '', false],
    ['   ', 'Untitled', false],
  ])('%j vs %j', (typed, title, expected) => {
    expect(titlesMatch(typed, title)).toBe(expected);
  });
});
