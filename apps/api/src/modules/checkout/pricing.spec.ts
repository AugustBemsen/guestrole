import { describe, expect, it } from 'vitest';
import { commissionCents } from './pricing';

describe('commissionCents', () => {
  it.each([
    [500, 50],
    [1000, 100],
    [1999, 200],
    [1995, 200],
    [1994, 199],
    [0, 0],
  ])('%i cents gross gives %i cents commission', (gross, commission) => {
    expect(commissionCents(gross)).toBe(commission);
  });

  it('refuses non-integer amounts', () => {
    expect(() => commissionCents(10.5)).toThrow();
  });
});
