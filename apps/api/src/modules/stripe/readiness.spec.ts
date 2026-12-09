import { describe, expect, it } from 'vitest';
import { isStripeReady, requirementsDue } from './readiness';
import type { ConnectAccount } from './stripe.gateway';

const ready: ConnectAccount = {
  id: 'acct_1',
  detailsSubmitted: true,
  chargesEnabled: true,
  payoutsEnabled: true,
  transfers: 'active',
  currentlyDue: [],
  pastDue: [],
  disabledReason: null,
};

describe('isStripeReady (GR-8)', () => {
  it('is true once details are submitted, transfers are active and payouts are enabled', () => {
    expect(isStripeReady(ready)).toBe(true);
  });

  it.each<[string, Partial<ConnectAccount>]>([
    ['details not submitted', { detailsSubmitted: false }],
    ['payouts disabled', { payoutsEnabled: false }],
    ['transfers pending', { transfers: 'pending' }],
    ['transfers not requested', { transfers: null }],
    ['account disabled', { disabledReason: 'requirements.past_due' }],
  ])('is false when %s', (_, change) => {
    expect(isStripeReady({ ...ready, ...change })).toBe(false);
  });
});

describe('requirementsDue', () => {
  it('merges past and currently due, without duplicates', () => {
    expect(
      requirementsDue({
        ...ready,
        currentlyDue: ['individual.ssn_last_4', 'external_account'],
        pastDue: ['external_account'],
      }),
    ).toEqual(['external_account', 'individual.ssn_last_4']);
  });
});
