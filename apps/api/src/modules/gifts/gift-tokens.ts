import { createHmac } from 'node:crypto';
import { hashToken } from '../auth/action-tokens.service';

export const GIFT_TOKENS_CONFIG = Symbol('GIFT_TOKENS_CONFIG');

export interface GiftTokensConfig {
  /** HMAC key for gift links. Rotating it invalidates every gift link, so it is separate from JWT_SECRET. */
  secret: string;
}

export function giftTokensConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GiftTokensConfig {
  const secret = env.GIFT_TOKEN_SECRET;
  if (env.NODE_ENV === 'production' && (!secret || secret.length < 32)) {
    throw new Error('GIFT_TOKEN_SECRET (at least 32 characters) is required in production');
  }
  return { secret: secret || 'dev-only-gift-token-secret-change-me-0123456789' };
}

export type GiftTokenPurpose = 'claim' | 'manage';

/**
 * A gift's claim link (`/claim/{token}`, for the recipient) and management link (`/gift/manage/{token}`, for the
 * buyer). Each is 32 bytes of HMAC-SHA256 over the purpose, the gift ID and a version, so the server can show the
 * buyer their links again (F06, F07, G01 resend) while the database keeps only SHA-256 hashes. The two purposes
 * give unrelated tokens: one never opens the other's page. Bumping `version` (admin reissue, GR-32) kills both.
 * Tokens carry nothing about the role or project.
 */
export function giftToken(
  config: GiftTokensConfig,
  purpose: GiftTokenPurpose,
  giftId: string,
  version: number,
): string {
  return createHmac('sha256', config.secret)
    .update(`guestrole:gift:${purpose}:${giftId}:${version}`)
    .digest('base64url');
}

export function giftTokenHash(
  config: GiftTokensConfig,
  purpose: GiftTokenPurpose,
  giftId: string,
  version: number,
): string {
  return hashToken(giftToken(config, purpose, giftId, version));
}

export const claimPath = (token: string) => `/claim/${encodeURIComponent(token)}`;
export const managePath = (token: string) => `/gift/manage/${encodeURIComponent(token)}`;
