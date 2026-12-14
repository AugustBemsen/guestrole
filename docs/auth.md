# Creator auth (GR-6)

Creators sign in with email and password. Fans never have accounts; they use single-purpose links (action tokens).

| Route                          | What it does                                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/register`      | Creates the user and creator (with a public slug from the display name), records terms and guidelines versions, sends C-E01 (verify email). |
| `POST /api/auth/login`         | Checks the argon2id hash and sets the session cookies.                                                                                      |
| `POST /api/auth/refresh`       | Rotates the refresh token. Reusing an old one revokes every session of that user, except within 30 s of its rotation (two tabs, GR-54).     |
| `POST /api/auth/logout`        | Revokes the refresh token (and closes its 30 s reuse window) and clears the cookies.                                                        |
| `POST /api/auth/verify`        | Consumes a verify-email token (24 h). An expired link returns 410 `link_expired`.                                                           |
| `POST /api/auth/verify/resend` | Sends a new link, at most 3 an hour (429 after that).                                                                                       |
| `POST /api/auth/forgot`        | Always 200 with the same message, so it does not reveal whether an email exists. Sends C-E02 (1 h link).                                    |
| `POST /api/auth/reset`         | Sets the new password, signs out every session, sends C-E03.                                                                                |
| `GET /api/auth/me`             | The signed-in creator.                                                                                                                      |

## Sessions

- Access token: JWT, 15 minutes, carries `sv` (the user's `session_version`). Bumping `session_version` (password reset) invalidates every access token at once.
- Refresh token: opaque, 30 days, stored hashed in `action_tokens` (purpose `refresh_session`), rotated on every use. Two tabs often refresh at the same moment: a token used in the last `REFRESH_REUSE_GRACE_SECONDS` (30) starts a fresh session instead of counting as theft. Logout, a password change and restriction close that window; after it, reuse still revokes every session.
- Cookies: `gr_access` (path `/`) and `gr_refresh` (path `/api/auth`), httpOnly, SameSite=Lax, Secure in production or with `COOKIE_SECURE=true`. Clients that cannot use cookies may send `Authorization: Bearer <access token>`.

## Guards

- `CreatorAuthGuard` protects creator routes and returns 403 `email_not_verified` until the email is verified, unless the route has `@AllowUnverified()`.
- `@CurrentUser()` gives the handler the authenticated user and creator ids.
- Rate limits (`@nestjs/throttler`): login is limited per IP and email; register and forgot per IP; resend is capped at 3 an hour per user. `RATE_LIMIT_ENABLED=false` turns them off (tests do).

## Env

`JWT_SECRET` (required in production, at least 32 characters), `COOKIE_SECURE`, `RATE_LIMIT_ENABLED`.
