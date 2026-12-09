export const STRIPE_CONFIG = Symbol('STRIPE_CONFIG');

export interface StripeConfig {
  /** Test-mode key (sk_test_…) until live money is approved. Empty means Stripe is not configured. */
  secretKey: string | undefined;
  /**
   * Signing secrets of the webhook endpoints, tried in turn: the platform endpoint (STRIPE_WEBHOOK_SECRET) and the
   * Connect endpoint (STRIPE_CONNECT_WEBHOOK_SECRET). Stripe sends `account.updated` for connected accounts only to
   * an endpoint that listens to connected accounts, and every endpoint has its own secret (GR-35).
   */
  webhookSecrets: string[];
  /** Connected accounts are US only for the beta (GR-8, decision 0001). */
  connectCountry: string;
}

export function stripeConfigFromEnv(env: NodeJS.ProcessEnv = process.env): StripeConfig {
  const secretKey = env.STRIPE_SECRET_KEY || undefined;
  if (secretKey && !secretKey.startsWith('sk_test_') && !liveModeAllowed(env)) {
    throw new Error(
      env.NODE_ENV === 'production'
        ? 'A live Stripe key needs STRIPE_LIVE_MODE=true (docs/go-live.md); the beta runs in test mode'
        : 'Only a Stripe test-mode key (sk_test_…) is allowed outside production',
    );
  }
  return {
    secretKey,
    webhookSecrets: [env.STRIPE_WEBHOOK_SECRET, env.STRIPE_CONNECT_WEBHOOK_SECRET].filter(
      (secret): secret is string => !!secret,
    ),
    connectCountry: 'US',
  };
}

/** Live keys only in production, and only once go-live is switched on on purpose (docs/go-live.md). */
export function liveModeAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' && env.STRIPE_LIVE_MODE === 'true';
}
