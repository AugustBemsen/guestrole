import { describe, expect, it } from 'vitest';
import { redactForLogs } from './safe-logger';

describe('redactForLogs', () => {
  it('removes emails, including in a Postgres unique violation', () => {
    expect(redactForLogs('Key (email)=(Sam.Fan+x@Example.co.uk) already exists.')).toBe(
      'Key (email)=([email]) already exists.',
    );
  });

  it('removes private object keys but keeps IDs', () => {
    const id = '0b6c1f0e-6a43-4a63-9d55-1c0a1c4b2f11';
    expect(redactForLogs(`NoSuchKey pm/${id}/${id} for material ${id}`)).toBe(
      `NoSuchKey [object-key] for material ${id}`,
    );
    expect(redactForLogs(`exports/${id}/${id}.zip`)).toBe('[object-key]');
  });

  it('removes JWTs and secure-link tokens', () => {
    // Built at runtime so no token-shaped literal sits in source (secret scanners flag those).
    const part = (value: object | string) =>
      Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
    const jwt = [part({ alg: 'HS256' }), part({ sub: '1' }), part('signature')].join('.');
    expect(redactForLogs(`Bearer ${jwt}`)).toBe('Bearer [token]');
    expect(redactForLogs('GET /api/cast/AbC_123-xyz?request=1')).toBe(
      'GET /api/cast/[token]?request=1',
    );
    expect(redactForLogs('https://w.test/claim/tok123 and /gift/manage/tok456')).toBe(
      'https://w.test/claim/[token] and /gift/manage/[token]',
    );
    expect(redactForLogs('/order/abc/status?t=secret.value')).toBe('/order/abc/status?t=[token]');
  });

  it('leaves ordinary messages alone', () => {
    const msg = 'Released 3 expired reservations for order 42';
    expect(redactForLogs(msg)).toBe(msg);
  });
});
