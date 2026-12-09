/** Stripe Connect status for the signed-in creator (GR-8). */
export interface StripeConnectStatus {
  /** An Express account exists (onboarding may be unfinished). */
  connected: boolean;
  /** Details submitted, transfers active, payouts enabled; required to publish. */
  stripeReady: boolean;
  /** Stripe requirement codes the creator must act on, e.g. `external_account`. */
  requirementsDue: string[];
}

/** A one-time Stripe-hosted URL to redirect the browser to. */
export interface StripeLink {
  url: string;
}
