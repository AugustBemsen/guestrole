import { join } from 'node:path';

/** Email settings from env. Sender domain and support inbox are P1 decisions, so they are config. */
export interface EmailConfig {
  provider: 'preview' | 'resend';
  from: string;
  supportEmail: string;
  /** Where admin alerts go (failed webhooks, emails, refunds, disputes). */
  adminAlertEmail: string;
  /** Send the policy-gated templates (POLICY_GATED_EMAILS) once GR-18 approves them. */
  policyGatedEnabled: boolean;
  /** Public web app URL used to build links in emails. */
  webUrl: string;
  resendApiKey?: string;
  /** Svix signing secret (whsec_…) of the provider webhook. */
  webhookSecret?: string;
  /** Folder the preview provider writes .html files to; null to keep them in memory only. */
  previewDir: string | null;
  /** First retry delay; doubles per attempt (3 attempts in total). */
  retryBaseMs: number;
}

export function emailConfigFromEnv(env: NodeJS.ProcessEnv = process.env): EmailConfig {
  const provider = env.EMAIL_PROVIDER === 'resend' ? 'resend' : 'preview';
  if (provider === 'resend' && !env.RESEND_API_KEY) {
    throw new Error('EMAIL_PROVIDER=resend needs RESEND_API_KEY');
  }
  return {
    provider,
    from: env.EMAIL_FROM ?? 'GuestRole <no-reply@guestrole.local>',
    supportEmail: env.SUPPORT_EMAIL ?? 'support@guestrole.local',
    adminAlertEmail: env.ADMIN_ALERT_EMAIL || env.SUPPORT_EMAIL || 'support@guestrole.local',
    policyGatedEnabled: env.EMAIL_POLICY_GATED_ENABLED === 'true',
    webUrl: (env.WEB_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
    resendApiKey: env.RESEND_API_KEY,
    webhookSecret: env.EMAIL_WEBHOOK_SECRET || undefined,
    previewDir:
      env.EMAIL_PREVIEW_DIR === 'none'
        ? null
        : (env.EMAIL_PREVIEW_DIR ?? join(process.cwd(), '.emails')),
    retryBaseMs: Number(env.EMAIL_RETRY_BASE_MS ?? 500),
  };
}

export const EMAIL_CONFIG = Symbol('EMAIL_CONFIG');
