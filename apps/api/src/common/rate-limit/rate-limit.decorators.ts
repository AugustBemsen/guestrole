import { SetMetadata } from '@nestjs/common';

export const LOGIN_LIMIT = 'rate-limit:login';

/**
 * Adds the `login` throttler (10 per 15 minutes per IP and email) to a route. Every other route skips it: a named
 * throttler otherwise applies to every route behind the guard.
 */
export const LoginRateLimit = () => SetMetadata(LOGIN_LIMIT, true);
