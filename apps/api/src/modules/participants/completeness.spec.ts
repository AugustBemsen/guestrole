import { STANDARD_PHOTO_SLOTS } from '@guestrole/shared';
import { describe, expect, it } from 'vitest';
import {
  checkCompleteness,
  type ConsentAnswers,
  consentRequirements,
  missingConsents,
  slotsForRole,
} from './completeness';

const allConsents: ConsentAnswers = {
  age18Plus: true,
  likeness: true,
  aiDisclosure: true,
  training: false,
  voice: false,
  refundPolicy: true,
};
const standard = STANDARD_PHOTO_SLOTS.map((s) => s.slot);

describe('slotsForRole (GR-13)', () => {
  it('always has the standard photos, with only the selfie required', () => {
    const slots = slotsForRole({ extras: [] });
    expect(slots.map((s) => s.slot)).toEqual(standard);
    expect(slots.filter((s) => s.required).map((s) => s.slot)).toEqual(['photo_selfie']);
  });

  it('adds valid extras and skips malformed ones', () => {
    const slots = slotsForRole({
      extras: [
        { slot: 'voice_line', label: 'Say your line', kind: 'voice' },
        { slot: 'costume', label: 'Your costume', kind: 'photo', required: false },
        { slot: 'Bad Slot', kind: 'photo' },
        { slot: 'doc', kind: 'pdf' },
        { slot: 'photo_selfie', kind: 'photo' },
        null,
      ],
    });
    expect(slots.slice(5)).toEqual([
      {
        slot: 'voice_line',
        label: 'Say your line',
        kind: 'voice',
        required: true,
        prompt: null,
        maxSeconds: 60,
      },
      { slot: 'costume', label: 'Your costume', kind: 'photo', required: false },
    ]);
  });
});

describe('consent requirements', () => {
  it('asks for training only when the project discloses it, and voice only for voice roles', () => {
    expect(consentRequirements(slotsForRole({ extras: [] }), {})).toEqual({
      training: false,
      voice: false,
      refundPolicy: true,
    });
    const voiceRole = slotsForRole({ extras: [{ slot: 'voice_line', kind: 'voice' }] });
    expect(consentRequirements(voiceRole, { modelTraining: true })).toEqual({
      training: true,
      voice: true,
      refundPolicy: true,
    });
    expect(consentRequirements(voiceRole, {}, { giftRecipient: true }).refundPolicy).toBe(false);
  });

  it('lists every unticked required box', () => {
    expect(
      missingConsents(
        { ...allConsents, age18Plus: false, refundPolicy: false },
        { training: true, voice: false, refundPolicy: true },
      ),
    ).toEqual(['age_18_plus', 'training', 'refund_policy']);
  });
});

describe('checkCompleteness', () => {
  const slots = slotsForRole({ extras: [{ slot: 'costume', kind: 'photo', required: false }] });
  const requirements = { training: false, voice: false, refundPolicy: true };

  it('is incomplete without the selfie, even with every optional angle', () => {
    const result = checkCompleteness({
      slots,
      filledSlots: standard.filter((s) => s !== 'photo_selfie'),
      consent: allConsents,
      requirements,
    });
    expect(result).toEqual({
      complete: false,
      missingSlots: ['photo_selfie'],
      missingConsents: [],
    });
  });

  it('needs a required extra', () => {
    const withExtra = slotsForRole({ extras: [{ slot: 'voice_line', kind: 'voice' }] });
    expect(
      checkCompleteness({
        slots: withExtra,
        filledSlots: ['photo_selfie'],
        consent: allConsents,
        requirements,
      }).missingSlots,
    ).toEqual(['voice_line']);
  });

  it('is incomplete without consent', () => {
    expect(
      checkCompleteness({ slots, filledSlots: standard, consent: null, requirements })
        .missingConsents,
    ).toEqual(['consent']);
  });

  it('is complete with just the selfie and consent; optional photos and extras are not needed', () => {
    expect(
      checkCompleteness({
        slots,
        filledSlots: ['photo_selfie'],
        consent: allConsents,
        requirements,
      }),
    ).toEqual({ complete: true, missingSlots: [], missingConsents: [] });
  });
});

describe('voice slots (GR-38)', () => {
  const role = (extra: Record<string, unknown>) => ({
    extras: [{ slot: 'voice_a', label: 'Line', kind: 'voice', required: false, ...extra }],
  });

  it('reads stored settings defensively', () => {
    const voiceOf = (extra: Record<string, unknown>) =>
      slotsForRole(role(extra)).find((s) => s.slot === 'voice_a')!;
    expect(voiceOf({})).toMatchObject({ prompt: null, maxSeconds: 60 });
    expect(voiceOf({ maxSeconds: 30, prompt: 'Hi' })).toMatchObject({
      prompt: 'Hi',
      maxSeconds: 30,
    });
    for (const bad of [0, -5, 301, 1.5, '30', null, Infinity]) {
      expect(voiceOf({ maxSeconds: bad }).maxSeconds).toBe(60);
    }
    expect(voiceOf({ prompt: 'x'.repeat(1000) }).prompt).toHaveLength(300);
  });

  it('needs voice consent once an optional recording is given', () => {
    const slots = slotsForRole(role({}));
    const requirements = consentRequirements(slots, {});
    expect(requirements.voice).toBe(false);
    const consent = {
      age18Plus: true,
      likeness: true,
      aiDisclosure: true,
      training: false,
      voice: false,
      refundPolicy: true,
    };
    const base = { slots, consent, requirements };
    expect(checkCompleteness({ ...base, filledSlots: ['photo_selfie'] }).complete).toBe(true);
    expect(
      checkCompleteness({ ...base, filledSlots: ['photo_selfie', 'voice_a'] }).missingConsents,
    ).toEqual(['voice']);
    expect(
      checkCompleteness({
        ...base,
        consent: { ...consent, voice: true },
        filledSlots: ['photo_selfie', 'voice_a'],
      }).complete,
    ).toBe(true);
  });
});
