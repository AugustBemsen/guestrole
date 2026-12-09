import type { ConnectAccount } from './stripe.gateway';

/**
 * A creator can publish and sell once Stripe can receive transfers and pay
 * them out: details submitted, the transfers capability active (decision 0001)
 * and payouts enabled (GR-8 default). Anything Stripe still needs keeps it false.
 */
export function isStripeReady(account: ConnectAccount): boolean {
  return (
    account.detailsSubmitted &&
    account.transfers === 'active' &&
    account.payoutsEnabled &&
    account.disabledReason === null
  );
}

/** Requirements the creator must act on now (shown in Studio, triggers C-E05). */
export function requirementsDue(account: ConnectAccount): string[] {
  return [...new Set([...account.pastDue, ...account.currentlyDue])].sort();
}
