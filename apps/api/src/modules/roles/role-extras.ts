import { BadRequestException } from '@nestjs/common';
import { FEATURES, type MaterialSlot, STANDARD_PHOTO_SLOTS } from '@guestrole/shared';
import { randomBytes } from 'node:crypto';
import type { RoleExtraSlotDto } from './roles.dto';

/**
 * Turns the creator's extra slots into what `roles.extras` stores (read back
 * by slotsForRole). Keeps given slot keys so uploads stay attached, makes a
 * key for new ones, and refuses duplicates, standard slot names and voice
 * slots while voice is a beta feature.
 */
export function normalizeExtras(input: RoleExtraSlotDto[]): MaterialSlot[] {
  const seen = new Set<string>(STANDARD_PHOTO_SLOTS.map((s) => s.slot));
  return input.map((e) => {
    if (e.kind === 'voice' && !FEATURES.voiceRequirements) {
      throw new BadRequestException({
        error: 'feature_disabled',
        message: 'Voice requirements are not available yet.',
      });
    }
    const slot = e.slot ?? `extra_${randomBytes(4).toString('hex')}`;
    if (seen.has(slot)) {
      throw new BadRequestException({ error: 'duplicate_slot', slot });
    }
    seen.add(slot);
    return { slot, label: e.label, kind: e.kind, required: e.required };
  });
}
