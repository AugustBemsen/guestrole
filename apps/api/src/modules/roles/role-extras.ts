import { BadRequestException } from '@nestjs/common';
import {
  type MaterialSlot,
  STANDARD_PHOTO_SLOTS,
  VOICE_DEFAULT_MAX_SECONDS,
} from '@guestrole/shared';
import { randomBytes } from 'node:crypto';
import { featureOn } from '../../common/features';
import type { RoleExtraSlotDto } from './roles.dto';

/**
 * Turns the creator's extra slots into what `roles.extras` stores (read back
 * by slotsForRole). Keeps given slot keys so uploads stay attached, makes a
 * key for new ones (`voice_…` for voice, GR-38), and refuses duplicates,
 * standard slot names, voice slots while voice is off, voice settings on a
 * photo slot and a slot key reused for the other kind.
 */
export function normalizeExtras(
  input: RoleExtraSlotDto[],
  previous: readonly MaterialSlot[] = [],
): MaterialSlot[] {
  const seen = new Set<string>(STANDARD_PHOTO_SLOTS.map((s) => s.slot));
  return input.map((e) => {
    if (e.kind === 'voice' && !featureOn('voiceRequirements')) {
      throw new BadRequestException({
        error: 'feature_disabled',
        message: 'Voice requirements are not available yet.',
      });
    }
    if (e.kind === 'photo' && (e.prompt != null || e.maxSeconds != null)) {
      throw new BadRequestException({
        error: 'invalid_extra',
        message: 'Only voice slots take a prompt and a maximum length.',
      });
    }
    const slot =
      e.slot ?? `${e.kind === 'voice' ? 'voice' : 'extra'}_${randomBytes(4).toString('hex')}`;
    if (seen.has(slot)) {
      throw new BadRequestException({ error: 'duplicate_slot', slot });
    }
    // A key keeps its kind: uploads already in it were checked as that kind.
    const before = previous.find((p) => p.slot === slot);
    if (before && before.kind !== e.kind) {
      throw new BadRequestException({ error: 'slot_kind_changed', slot });
    }
    seen.add(slot);
    if (e.kind === 'voice') {
      return {
        slot,
        label: e.label,
        kind: e.kind,
        required: e.required,
        prompt: e.prompt ? e.prompt : null,
        maxSeconds: e.maxSeconds ?? VOICE_DEFAULT_MAX_SECONDS,
      };
    }
    return { slot, label: e.label, kind: e.kind, required: e.required };
  });
}
