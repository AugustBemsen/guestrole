import { describe, expect, it } from 'vitest';
import { assertNoMysteryRoleNamed, namesRole, recipientSafeRole } from './secrecy';

describe('mystery secrecy', () => {
  it('namesRole matches whole words in any case, not parts of words', () => {
    expect(namesRole('Our villain is ready!', 'Villain')).toBe(true);
    expect(namesRole('VILLAIN', 'villain')).toBe(true);
    expect(namesRole('a villainous plan', 'Villain')).toBe(false);
    expect(namesRole('Thanks from GuestRole', 'Guest')).toBe(false);
    expect(namesRole('Meet the Getaway   Driver tonight', 'Getaway Driver')).toBe(true);
    expect(namesRole('Dr. Who (2) returns', 'Dr. Who (2)')).toBe(true);
    expect(namesRole('Café Owner scene', 'café owner')).toBe(true);
    expect(namesRole('anything', 'DJ')).toBe(false);
    expect(namesRole('anything', null)).toBe(false);
  });

  it('assertNoMysteryRoleNamed refuses text that names a mystery role', () => {
    expect(() => assertNoMysteryRoleNamed(['The Villain scene moved'], ['Villain'])).toThrow();
    expect(() =>
      assertNoMysteryRoleNamed(['Editing takes longer', null], ['Villain']),
    ).not.toThrow();
    expect(() => assertNoMysteryRoleNamed([], ['Villain'])).not.toThrow();
  });

  it('recipientSafeRole carries only the disclosure and the slots', () => {
    const safe = recipientSafeRole({
      recipientDisclosure: 'A short cameo.',
      extras: [{ slot: 'hat', label: 'Wearing a hat', kind: 'photo', required: false }],
    } as never);
    expect(Object.keys(safe).sort()).toEqual(['disclosure', 'slots']);
    expect(safe.slots.map((s) => s.slot)).toContain('photo_selfie');
    expect(Object.keys(safe.slots[0]).sort()).toEqual(['kind', 'label', 'required', 'slot']);
  });
});
