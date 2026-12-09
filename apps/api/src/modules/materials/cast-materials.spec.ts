import { describe, expect, it } from 'vitest';
import { fileSlug, firstName, materialFileName } from './cast-materials';

describe('materialFileName (GR-20)', () => {
  it('is {role}-{spot}-{slot}-v{version}.{ext}', () => {
    expect(
      materialFileName('Villain', 2, { slot: 'photo_selfie', version: 3, mime: 'image/jpeg' }),
    ).toBe('villain-2-photo_selfie-v3.jpg');
    expect(
      materialFileName('Lead Singer', 1, { slot: 'voice_line', version: 1, mime: 'audio/x-m4a' }),
    ).toBe('lead-singer-1-voice_line-v1.m4a');
  });
  it('never puts unsafe characters in a name', () => {
    expect(fileSlug('Café "Owner" / ../etc')).toBe('cafe-owner-etc');
    expect(fileSlug('🎬')).toBe('role');
    expect(fileSlug('x'.repeat(100))).toHaveLength(40);
  });
});

describe('firstName', () => {
  it('shows the first name only', () => {
    expect(firstName('  Grace   Hopper ')).toBe('Grace');
    expect(firstName('Ada')).toBe('Ada');
    expect(firstName('  ')).toBeNull();
    expect(firstName(null)).toBeNull();
  });
});
