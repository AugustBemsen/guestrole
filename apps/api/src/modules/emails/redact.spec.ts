import { describe, expect, it } from 'vitest';
import { redact } from './email.service';

describe('alert redaction', () => {
  it('removes email addresses from technical messages', () => {
    expect(
      redact(
        'duplicate key value violates unique constraint: Key (email)=(Fan.Name@example.com) exists',
      ),
    ).toBe('duplicate key value violates unique constraint: Key (email)=([email]) exists');
    expect(redact('charge.refunded: boom')).toBe('charge.refunded: boom');
  });
});
