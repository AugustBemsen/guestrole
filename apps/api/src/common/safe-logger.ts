import { ConsoleLogger } from '@nestjs/common';

/** Email addresses anywhere in a string. */
const EMAIL = /[^\s@()<>"',;:=]+@[^\s@()<>"',;:=]+\.[a-z]{2,}/gi;
/** Private storage keys: fan media (`pm/…`) and materials ZIPs (`exports/…`). */
const OBJECT_KEY = /\b(?:pm|exports)\/[A-Za-z0-9._\-/]+/g;
/** JWTs (session, admin and action tokens). */
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
/** Secure links: the token after a link path or in a `t=` / `token=` parameter. */
const LINK_TOKEN =
  /(\/(?:cast|claim|gift\/manage|u|order\/[0-9a-f-]+\/status)\/|[?&](?:t|token)=)[A-Za-z0-9_\-.%]+/gi;

/**
 * Removes personal data and secrets from text bound for logs (GR-34): emails, private object keys, JWTs and
 * secure-link tokens. Names cannot be found by pattern, so code never logs them; this catches the rest, such as
 * a database error quoting a unique email or an S3 error naming a key.
 */
export function redactForLogs(text: string): string {
  return text
    .replace(JWT, '[token]')
    .replace(LINK_TOKEN, '$1[token]')
    .replace(OBJECT_KEY, '[object-key]')
    .replace(EMAIL, '[email]');
}

function scrub(value: unknown): unknown {
  if (typeof value === 'string') return redactForLogs(value);
  if (value instanceof Error) {
    const copy = new Error(redactForLogs(value.message));
    copy.name = value.name;
    copy.stack = value.stack ? redactForLogs(value.stack) : undefined;
    return copy;
  }
  return value;
}

/**
 * The app's logger: Nest's console logger with every message, error and stack passed through redactForLogs, so
 * framework logs (unhandled exceptions) are covered as well as ours.
 */
export class SafeLogger extends ConsoleLogger {
  override log(message: unknown, ...rest: unknown[]) {
    super.log(scrub(message), ...rest.map(scrub));
  }
  override warn(message: unknown, ...rest: unknown[]) {
    super.warn(scrub(message), ...rest.map(scrub));
  }
  override error(message: unknown, ...rest: unknown[]) {
    super.error(scrub(message), ...rest.map(scrub));
  }
  override debug(message: unknown, ...rest: unknown[]) {
    super.debug(scrub(message), ...rest.map(scrub));
  }
  override verbose(message: unknown, ...rest: unknown[]) {
    super.verbose(scrub(message), ...rest.map(scrub));
  }
  override fatal(message: unknown, ...rest: unknown[]) {
    super.fatal(scrub(message), ...rest.map(scrub));
  }
}
