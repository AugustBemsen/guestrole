import { COMMISSION_BPS } from '@guestrole/shared';

/** Platform commission in integer cents: round(gross * 10%), no floats. */
export function commissionCents(grossCents: number): number {
  if (!Number.isInteger(grossCents) || grossCents < 0)
    throw new Error('gross must be integer cents');
  return Math.round((grossCents * COMMISSION_BPS) / 10_000);
}
