import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { liveModeAllowed, stripeConfigFromEnv } from '../modules/stripe/stripe.config';
import { assertProductionEnv, checkProductionEnv } from './production-env';

const secret = () => randomBytes(32).toString('base64url');
// Placeholder values shaped like real ones; none is a real credential.
function readyEnv(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://app:pw@db.internal.example:5432/guestrole',
    DATABASE_SSL: 'true',
    DATABASE_MIGRATIONS_RUN: 'false',
    JWT_SECRET: secret(),
    GIFT_TOKEN_SECRET: secret(),
    WEB_URL: 'https://guestrole.example',
    WEB_ORIGINS: 'https://guestrole.example,https://www.guestrole.example',
    STRIPE_SECRET_KEY: `sk_test_${secret()}`,
    STRIPE_WEBHOOK_SECRET: `whsec_${secret()}`,
    STRIPE_CONNECT_WEBHOOK_SECRET: `whsec_${secret()}`,
    EMAIL_PROVIDER: 'resend',
    RESEND_API_KEY: `re_${secret()}`,
    EMAIL_WEBHOOK_SECRET: `whsec_${secret()}`,
    EMAIL_FROM: 'GuestRole <no-reply@mail.guestrole.example>',
    SUPPORT_EMAIL: 'support@guestrole.example',
    ADMIN_ALERT_EMAIL: 'alerts@guestrole.example',
    S3_ENDPOINT: 'https://account.r2.example',
    S3_ACCESS_KEY_ID: 'key',
    S3_SECRET_ACCESS_KEY: secret(),
    PUBLIC_ASSETS_URL: 'https://assets.guestrole.example',
    STORAGE_CREATE_BUCKETS: 'false',
    MALWARE_SCAN: 'clamd',
    CLAMD_HOST: 'clamav.internal.example',
  };
}

describe('checkProductionEnv (GR-35)', () => {
  it('checks nothing outside production', () => {
    expect(checkProductionEnv({ NODE_ENV: 'development' })).toEqual({ errors: [], warnings: [] });
  });

  it('passes a complete production environment', () => {
    expect(checkProductionEnv(readyEnv())).toEqual({ errors: [], warnings: [] });
    expect(() => assertProductionEnv(readyEnv())).not.toThrow();
  });

  it('lists every problem of an empty production environment at once', () => {
    const { errors } = checkProductionEnv({ NODE_ENV: 'production' });
    for (const name of [
      'DATABASE_URL',
      'DATABASE_MIGRATIONS_RUN',
      'JWT_SECRET',
      'GIFT_TOKEN_SECRET',
      'WEB_URL',
      'WEB_ORIGINS',
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
      'STRIPE_CONNECT_WEBHOOK_SECRET',
      'EMAIL_PROVIDER',
      'RESEND_API_KEY',
      'EMAIL_WEBHOOK_SECRET',
      'ADMIN_ALERT_EMAIL',
      'S3_ENDPOINT',
      'PUBLIC_ASSETS_URL',
    ]) {
      expect(
        errors.some((e) => e.startsWith(name)),
        name,
      ).toBe(true);
    }
    expect(() => assertProductionEnv({ NODE_ENV: 'production' })).toThrow(/- STRIPE_SECRET_KEY/);
  });

  it('never echoes a value in a message', () => {
    const env = {
      ...readyEnv(),
      JWT_SECRET: 'short-secret-value',
      WEB_URL: 'http://localhost:5173',
    };
    const all = Object.values(checkProductionEnv(env)).flat().join('\n');
    expect(all).not.toContain('short-secret-value');
    expect(all).not.toContain('localhost:5173');
  });

  it.each([
    ['WEB_URL', 'http://guestrole.example'],
    ['WEB_URL', 'https://localhost'],
    ['WEB_ORIGINS', 'https://guestrole.example,http://localhost:5173'],
    ['WEB_ORIGINS', 'https://other.example'],
    ['DATABASE_URL', 'postgres://u:p@localhost:5432/db'],
    ['DATABASE_MIGRATIONS_RUN', 'true'],
    ['EMAIL_PROVIDER', 'preview'],
    ['EMAIL_FROM', 'GuestRole <no-reply@guestrole.local>'],
    ['SUPPORT_EMAIL', 'support@guestrole.local'],
    ['S3_ENDPOINT', 'http://localhost:9000'],
    ['STORAGE_CREATE_BUCKETS', 'true'],
    ['RATE_LIMIT_ENABLED', 'false'],
    ['RATE_LIMIT_STORE', 'memory'],
    ['COOKIE_SECURE', 'false'],
    ['STRIPE_SECRET_KEY', 'pk_test_abc'],
  ])('refuses %s=%s', (name, value) => {
    expect(checkProductionEnv({ ...readyEnv(), [name]: value }).errors).not.toEqual([]);
  });

  it('refuses the same secret for sessions and gift links', () => {
    const env = readyEnv();
    env.GIFT_TOKEN_SECRET = env.JWT_SECRET;
    expect(checkProductionEnv(env).errors).toContain(
      'JWT_SECRET and GIFT_TOKEN_SECRET must differ',
    );
  });

  it('keeps live money behind STRIPE_LIVE_MODE, and the flag needs a live key', () => {
    const live = { ...readyEnv(), STRIPE_SECRET_KEY: `sk_live_${secret()}` };
    expect(checkProductionEnv(live).errors.join()).toMatch(/STRIPE_LIVE_MODE is not true/);
    expect(checkProductionEnv({ ...live, STRIPE_LIVE_MODE: 'true' }).errors).toEqual([]);
    expect(checkProductionEnv({ ...readyEnv(), STRIPE_LIVE_MODE: 'true' }).errors.join()).toMatch(
      /test key/,
    );
  });

  it('warns about settings that are allowed but risky', () => {
    const { errors, warnings } = checkProductionEnv({
      ...readyEnv(),
      DATABASE_SSL: 'false',
      JOBS_ENABLED: 'false',
      DATABASE_LOGGING: 'true',
    });
    expect(errors).toEqual([]);
    expect(warnings).toHaveLength(3);
  });

  it('checks the malware scanner settings (GR-39)', () => {
    const off = checkProductionEnv({
      ...readyEnv(),
      MALWARE_SCAN: undefined,
      CLAMD_HOST: undefined,
    });
    expect(off.errors).toEqual([]);
    expect(off.warnings.join()).toMatch(/MALWARE_SCAN is off/);
    expect(checkProductionEnv({ ...readyEnv(), CLAMD_HOST: '' }).errors.join()).toMatch(
      /CLAMD_HOST is required/,
    );
    expect(checkProductionEnv({ ...readyEnv(), MALWARE_SCAN: 'true' }).errors.join()).toMatch(
      /MALWARE_SCAN must be off or clamd/,
    );
  });
});

describe('stripeConfigFromEnv (GR-35)', () => {
  it('collects the platform and Connect webhook secrets', () => {
    expect(
      stripeConfigFromEnv({
        STRIPE_WEBHOOK_SECRET: 'whsec_a',
        STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_b',
      }).webhookSecrets,
    ).toEqual(['whsec_a', 'whsec_b']);
    expect(stripeConfigFromEnv({ STRIPE_WEBHOOK_SECRET: '' }).webhookSecrets).toEqual([]);
  });

  it('refuses a live key unless production has STRIPE_LIVE_MODE=true', () => {
    const key = `sk_live_${secret()}`;
    expect(() => stripeConfigFromEnv({ STRIPE_SECRET_KEY: key })).toThrow(/test-mode key/);
    expect(() => stripeConfigFromEnv({ NODE_ENV: 'production', STRIPE_SECRET_KEY: key })).toThrow(
      /STRIPE_LIVE_MODE/,
    );
    const env = { NODE_ENV: 'production', STRIPE_LIVE_MODE: 'true', STRIPE_SECRET_KEY: key };
    expect(stripeConfigFromEnv(env).secretKey).toBe(key);
    expect(liveModeAllowed({ STRIPE_LIVE_MODE: 'true' })).toBe(false);
  });
});
