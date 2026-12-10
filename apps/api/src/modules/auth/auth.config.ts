export interface AuthConfig {
  jwtSecret: string;
  /** Secure cookies (HTTPS only). On outside local dev. */
  secureCookies: boolean;
}

export function authConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const production = env.NODE_ENV === 'production';
  if (production && (!env.JWT_SECRET || env.JWT_SECRET.length < 32)) {
    throw new Error('JWT_SECRET (at least 32 characters) is required in production');
  }
  return {
    jwtSecret: env.JWT_SECRET || 'dev-only-jwt-secret-change-me-0123456789',
    secureCookies: production || env.COOKIE_SECURE === 'true',
  };
}

export const AUTH_CONFIG = Symbol('AUTH_CONFIG');

export const ACCESS_COOKIE = 'gr_access';
export const REFRESH_COOKIE = 'gr_refresh';
/** The refresh cookie is only sent to the auth routes. */
export const REFRESH_COOKIE_PATH = '/api/auth';
