export const STRIPE_CONFIG = Symbol('STRIPE_CONFIG');

export interface StripeConfig {
  /** Test-mode key (sk_test_…) until live money is approved. Empty means Stripe is not configured. */
  secretKey: string | undefined;
  webhookSecret: string | undefined;
  /** Connected accounts are US only for the beta (GR-8, decision 0001). */
  connectCountry: string;
}

export function stripeConfigFromEnv(env: NodeJS.ProcessEnv = process.env): StripeConfig {
  const secretKey = env.STRIPE_SECRET_KEY || undefined;
  if (secretKey && env.NODE_ENV !== 'production' && !secretKey.startsWith('sk_test_')) {
    throw new Error('Only a Stripe test-mode key (sk_test_…) is allowed outside production');
  }
  return {
    secretKey,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET || undefined,
    connectCountry: 'US',
  };
}
