/** Signed-in creator session, `GET /api/auth/me` (GR-6). */
export interface SessionUser {
  id: string;
  email: string;
  emailVerified: boolean;
  creator: { id: string; slug: string | null; displayName: string; stripeReady: boolean };
}

export interface RegisterInput {
  email: string;
  /** At least 10 characters. */
  password: string;
  displayName: string;
  acceptTerms: true;
  acceptGuidelines: true;
}

export interface LoginInput {
  email: string;
  password: string;
}

/**
 * Login, register and refresh. The browser uses the httpOnly cookies; the
 * access token is also returned for API tools.
 */
export interface SessionResponse {
  user: SessionUser;
  accessToken: string;
  expiresIn: number;
}

export interface VerifyEmailResult {
  verified: true;
  alreadyVerified: boolean;
}
