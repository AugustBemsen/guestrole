import { describe, expect, it } from 'vitest';
import { hashToken } from '../auth/action-tokens.service';
import { giftToken, giftTokenHash, giftTokensConfigFromEnv } from './gift-tokens';

const config = { secret: 'a'.repeat(40) };
const id = '7d1c5f8e-2b4a-4c3e-9f10-123456789abc';

describe('gift tokens', () => {
  it('are stable, so the server can show a link again', () => {
    expect(giftToken(config, 'claim', id, 0)).toBe(giftToken(config, 'claim', id, 0));
    expect(giftTokenHash(config, 'claim', id, 0)).toBe(
      hashToken(giftToken(config, 'claim', id, 0)),
    );
  });

  it('differ by purpose, version, gift and secret', () => {
    const base = giftToken(config, 'claim', id, 0);
    expect(giftToken(config, 'manage', id, 0)).not.toBe(base);
    expect(giftToken(config, 'claim', id, 1)).not.toBe(base);
    expect(giftToken(config, 'claim', id.replace('7', '8'), 0)).not.toBe(base);
    expect(giftToken({ secret: 'b'.repeat(40) }, 'claim', id, 0)).not.toBe(base);
  });

  it('are URL safe and carry nothing readable', () => {
    const t = giftToken(config, 'manage', id, 0);
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(t).not.toContain(id.slice(0, 8));
  });

  it('need a real secret in production', () => {
    expect(() => giftTokensConfigFromEnv({ NODE_ENV: 'production' })).toThrow(/GIFT_TOKEN_SECRET/);
    expect(() =>
      giftTokensConfigFromEnv({ NODE_ENV: 'production', GIFT_TOKEN_SECRET: 'short' }),
    ).toThrow();
    expect(giftTokensConfigFromEnv({ NODE_ENV: 'test' }).secret.length).toBeGreaterThanOrEqual(32);
  });
});
