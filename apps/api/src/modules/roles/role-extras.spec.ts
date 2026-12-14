import { afterEach, describe, expect, it } from 'vitest';
import { normalizeExtras } from './role-extras';
import type { RoleExtraSlotDto } from './roles.dto';

const voice = (over: Partial<RoleExtraSlotDto> = {}) =>
  ({ label: 'Line', kind: 'voice', required: true, ...over }) as RoleExtraSlotDto;

describe('normalizeExtras (GR-38 voice)', () => {
  afterEach(() => {
    delete process.env.FEATURE_VOICE_REQUIREMENTS;
  });

  it('refuses voice while the feature is off (the launch default)', () => {
    expect(() => normalizeExtras([voice()])).toThrow(/not available/);
    process.env.FEATURE_VOICE_REQUIREMENTS = 'false';
    expect(() => normalizeExtras([voice()])).toThrow(/not available/);
  });

  it('keys new voice slots voice_*, defaults the limit and empties a blank prompt', () => {
    process.env.FEATURE_VOICE_REQUIREMENTS = 'true';
    const [slot] = normalizeExtras([voice({ prompt: '' })]);
    expect(slot).toMatchObject({ kind: 'voice', prompt: null, maxSeconds: 60 });
    expect(slot.slot).toMatch(/^voice_[0-9a-f]{8}$/);
  });

  it('refuses voice settings on a photo slot and a kind change of an existing key', () => {
    process.env.FEATURE_VOICE_REQUIREMENTS = 'true';
    expect(() =>
      normalizeExtras([{ label: 'P', kind: 'photo', required: true, maxSeconds: 9 }]),
    ).toThrow();
    expect(() =>
      normalizeExtras(
        [voice({ slot: 'extra_1' })],
        [{ slot: 'extra_1', label: 'P', kind: 'photo', required: true }],
      ),
    ).toThrow();
    expect(
      normalizeExtras(
        [voice({ slot: 'voice_1', maxSeconds: 30 })],
        [{ slot: 'voice_1', label: 'Line', kind: 'voice', required: true, maxSeconds: 60 }],
      )[0],
    ).toMatchObject({ slot: 'voice_1', maxSeconds: 30 });
  });
});
