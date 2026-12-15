import { describe, expect, it } from 'vitest';
import { dollarsToCents, estimateEarnings, formatUsd } from './earnings';

describe('estimateEarnings', () => {
  it('matches the design example: 10 roles x 2 spots x $50', () => {
    expect(estimateEarnings({ roles: 10, spotsPerRole: 2, avgPriceCents: 5000 })).toEqual({
      salesCents: 100_000,
      commissionCents: 10_000,
      earningsCents: 90_000,
    });
  });

  it('rounds the commission to whole cents like checkout', () => {
    // 1 x 1 x $0.05: 10% is half a cent.
    expect(estimateEarnings({ roles: 1, spotsPerRole: 1, avgPriceCents: 5 })).toEqual({
      salesCents: 5,
      commissionCents: 1,
      earningsCents: 4,
    });
  });

  it('clamps negative, fractional, huge and NaN inputs', () => {
    expect(estimateEarnings({ roles: -3, spotsPerRole: 2, avgPriceCents: 5000 }).salesCents).toBe(
      0,
    );
    expect(estimateEarnings({ roles: 2.9, spotsPerRole: 1, avgPriceCents: 100 }).salesCents).toBe(
      200,
    );
    expect(
      estimateEarnings({ roles: Number.NaN, spotsPerRole: 1, avgPriceCents: 100 }).salesCents,
    ).toBe(0);
    const max = estimateEarnings({ roles: 1e9, spotsPerRole: 1e9, avgPriceCents: 1e12 });
    expect(Number.isSafeInteger(max.salesCents)).toBe(true);
  });
});

describe('dollarsToCents', () => {
  it('reads whole dollars only', () => {
    expect(dollarsToCents('50')).toBe(5000);
    expect(dollarsToCents(' 7 ')).toBe(700);
    expect(dollarsToCents('')).toBe(0);
    expect(dollarsToCents('12.5')).toBe(0);
    expect(dollarsToCents('-4')).toBe(0);
    expect(dollarsToCents('1e3')).toBe(0);
  });
});

describe('formatUsd', () => {
  it('drops cents when whole', () => {
    expect(formatUsd(100_000)).toBe('$1,000');
    expect(formatUsd(1250)).toBe('$12.50');
  });
});
