/**
 * Where to send a creator after login. Only same-site paths are allowed, so a
 * crafted `?next=` link can never bounce someone to another site.
 */
export const DEFAULT_AFTER_LOGIN = '/dashboard';

export function safeNextPath(next: unknown): string {
  if (typeof next !== 'string') return DEFAULT_AFTER_LOGIN;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) {
    return DEFAULT_AFTER_LOGIN;
  }
  // Control characters (tabs, newlines) can be stripped by browsers into `//`.
  if ([...next].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)) {
    return DEFAULT_AFTER_LOGIN;
  }
  return next;
}
