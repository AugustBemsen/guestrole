/**
 * Boot-time check of the production environment (GR-35). With NODE_ENV=production the API refuses to start
 * while any `errors` remain, and lists them all at once so one redeploy fixes everything. `warnings` are logged
 * only. Values are never echoed: the messages name variables, not their contents.
 *
 * Outside production nothing is checked: local and test setups keep their defaults.
 */
export interface EnvReport {
  errors: string[];
  warnings: string[];
}

const LOCAL_HOST = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/i;

function httpsUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !LOCAL_HOST.test(url.hostname);
  } catch {
    return false;
  }
}

function emailDomain(value: string | undefined): string | undefined {
  return value?.match(/@([^\s>]+)>?\s*$/)?.[1]?.toLowerCase();
}

export function checkProductionEnv(env: NodeJS.ProcessEnv = process.env): EnvReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (env.NODE_ENV !== 'production') return { errors, warnings };
  const need = (name: string, why: string) => {
    if (!env[name]) errors.push(`${name} is required (${why})`);
  };

  // Database: migrations run from CI before the deploy (deploy.yml), never by each instance on boot.
  need('DATABASE_URL', 'production database');
  if (env.DATABASE_URL && /@(localhost|127\.0\.0\.1)[:/]/.test(env.DATABASE_URL)) {
    errors.push('DATABASE_URL points at localhost');
  }
  if (env.DATABASE_MIGRATIONS_RUN !== 'false') {
    errors.push('DATABASE_MIGRATIONS_RUN must be false: migrations run in the deploy workflow');
  }
  if (env.DATABASE_SSL !== 'true') warnings.push('DATABASE_SSL is not true');

  // Secrets with a minimum length (also enforced by their modules).
  for (const name of ['JWT_SECRET', 'GIFT_TOKEN_SECRET']) {
    if ((env[name] ?? '').length < 32) errors.push(`${name} needs at least 32 characters`);
  }
  if (env.JWT_SECRET && env.JWT_SECRET === env.GIFT_TOKEN_SECRET) {
    errors.push('JWT_SECRET and GIFT_TOKEN_SECRET must differ');
  }

  // URLs: HTTPS on real hosts only.
  if (!httpsUrl(env.WEB_URL)) errors.push('WEB_URL must be an https URL on the public domain');
  const origins = (env.WEB_ORIGINS ?? '').split(',').filter(Boolean);
  if (origins.length === 0 || !origins.every(httpsUrl)) {
    errors.push('WEB_ORIGINS must list the https web origins only');
  }
  if (httpsUrl(env.WEB_URL) && !origins.includes(new URL(env.WEB_URL!).origin)) {
    errors.push('WEB_ORIGINS must include the origin of WEB_URL');
  }
  if (env.COOKIE_SECURE === 'false') errors.push('COOKIE_SECURE cannot be false');

  // Stripe: test mode until go-live (docs/go-live.md).
  need('STRIPE_SECRET_KEY', 'test-mode key sk_test_… for the beta');
  need('STRIPE_WEBHOOK_SECRET', 'signing secret of the platform webhook endpoint');
  need(
    'STRIPE_CONNECT_WEBHOOK_SECRET',
    'signing secret of the Connect webhook endpoint, for account.updated',
  );
  const key = env.STRIPE_SECRET_KEY ?? '';
  if (key && !/^(sk|rk)_(test|live)_/.test(key))
    errors.push('STRIPE_SECRET_KEY is not a Stripe secret key');
  if (key.includes('_live_') && env.STRIPE_LIVE_MODE !== 'true') {
    errors.push(
      'STRIPE_SECRET_KEY is a live key but STRIPE_LIVE_MODE is not true (docs/go-live.md)',
    );
  }
  if (env.STRIPE_LIVE_MODE === 'true' && !key.includes('_live_')) {
    errors.push('STRIPE_LIVE_MODE is true but STRIPE_SECRET_KEY is a test key');
  }

  // Email: real provider, sender on a verified domain, alerts to a person.
  if (env.EMAIL_PROVIDER !== 'resend') errors.push('EMAIL_PROVIDER must be resend');
  need('RESEND_API_KEY', 'email sending');
  need('EMAIL_WEBHOOK_SECRET', 'Resend webhook for bounces and complaints');
  need('EMAIL_FROM', 'sender on the verified domain');
  need('SUPPORT_EMAIL', 'reply address in every email');
  need('ADMIN_ALERT_EMAIL', 'failed webhooks, refunds and server errors are emailed here');
  const fromDomain = emailDomain(env.EMAIL_FROM);
  if (env.EMAIL_FROM && (!fromDomain || fromDomain.endsWith('.local'))) {
    errors.push('EMAIL_FROM must be an address on the verified sender domain');
  }
  for (const name of ['SUPPORT_EMAIL', 'ADMIN_ALERT_EMAIL']) {
    if (env[name]?.toLowerCase().endsWith('.local')) errors.push(`${name} is a .local address`);
  }

  // Storage: managed buckets, created and configured by hand (docs/deploy.md).
  for (const name of ['S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'])
    need(name, 'storage');
  if (env.S3_ENDPOINT && !httpsUrl(env.S3_ENDPOINT))
    errors.push('S3_ENDPOINT must be an https URL');
  if (!httpsUrl(env.PUBLIC_ASSETS_URL))
    errors.push('PUBLIC_ASSETS_URL must be the https URL of the public bucket');
  if (env.STORAGE_CREATE_BUCKETS === 'true')
    errors.push('STORAGE_CREATE_BUCKETS is for local MinIO only');

  // Malware scanning (GR-39): optional for the beta, needs a reachable clamd when on.
  if (env.MALWARE_SCAN === 'clamd') {
    need('CLAMD_HOST', 'clamd host for MALWARE_SCAN=clamd');
  } else if (env.MALWARE_SCAN && env.MALWARE_SCAN !== 'off') {
    errors.push('MALWARE_SCAN must be off or clamd');
  } else {
    warnings.push('MALWARE_SCAN is off: fan uploads are not scanned for malware');
  }

  // Hardening (GR-34).
  if (env.RATE_LIMIT_ENABLED === 'false') errors.push('RATE_LIMIT_ENABLED cannot be false');
  if (env.RATE_LIMIT_STORE === 'memory')
    errors.push('RATE_LIMIT_STORE=memory is for a single local process');
  if (env.DATABASE_LOGGING === 'true')
    warnings.push('DATABASE_LOGGING is on: SQL parameters are logged');
  if (env.JOBS_ENABLED === 'false') {
    warnings.push('JOBS_ENABLED is false: run exactly one other instance with jobs on');
  }
  if (env.EMAIL_POLICY_GATED_ENABLED === 'true') {
    warnings.push('EMAIL_POLICY_GATED_ENABLED is true: only after the GR-18 policy approval');
  }
  return { errors, warnings };
}

/** Throws one error listing every problem; logs warnings through `warn`. */
export function assertProductionEnv(
  env: NodeJS.ProcessEnv = process.env,
  warn: (message: string) => void = () => undefined,
): void {
  const { errors, warnings } = checkProductionEnv(env);
  warnings.forEach(warn);
  if (errors.length > 0) {
    throw new Error(
      `Production environment is not ready (docs/deploy.md):\n${errors.map((e) => `- ${e}`).join('\n')}`,
    );
  }
}
