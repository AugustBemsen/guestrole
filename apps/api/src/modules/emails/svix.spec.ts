import { describe, expect, it } from 'vitest';
import { signSvix, verifySvixSignature } from './svix';

const SECRET = 'whsec_' + Buffer.from('unit-test-secret').toString('base64');

describe('verifySvixSignature', () => {
  const body = JSON.stringify({ type: 'email.delivered', data: { email_id: 'e1' } });

  it('accepts a valid signature', () => {
    const h = signSvix(SECRET, 'msg_1', body);
    expect(
      verifySvixSignature(
        SECRET,
        { id: h['svix-id'], timestamp: h['svix-timestamp'], signature: h['svix-signature'] },
        body,
      ),
    ).toBe(true);
  });

  it('rejects a tampered body, a wrong secret and an old timestamp', () => {
    const h = signSvix(SECRET, 'msg_1', body);
    const headers = {
      id: h['svix-id'],
      timestamp: h['svix-timestamp'],
      signature: h['svix-signature'],
    };
    expect(verifySvixSignature(SECRET, headers, body + ' ')).toBe(false);
    expect(
      verifySvixSignature('whsec_' + Buffer.from('other').toString('base64'), headers, body),
    ).toBe(false);
    const old = signSvix(SECRET, 'msg_1', body, Math.floor(Date.now() / 1000) - 3600);
    expect(
      verifySvixSignature(
        SECRET,
        { id: old['svix-id'], timestamp: old['svix-timestamp'], signature: old['svix-signature'] },
        body,
      ),
    ).toBe(false);
    expect(verifySvixSignature(SECRET, {}, body)).toBe(false);
  });
});
