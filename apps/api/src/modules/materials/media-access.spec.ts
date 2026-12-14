import { MaterialAccessState, PaymentStatus } from '@guestrole/shared';
import { describe, expect, it } from 'vitest';
import { canDownload, type MaterialAccessFacts, type MediaActor } from './media-access';

const paidMaterial: MaterialAccessFacts = {
  participantId: 'p1',
  projectCreatorId: 'c1',
  orderPaymentStatus: PaymentStatus.Paid,
  hasConsent: true,
  accessState: MaterialAccessState.Available,
  verified: true,
  deleted: false,
};
const creator: MediaActor = { kind: 'creator', creatorId: 'c1' };

describe('canDownload (GR-12 authz matrix)', () => {
  it.each<[string, MediaActor, Partial<MaterialAccessFacts>, boolean | string]>([
    ['creator of the project, paid and consented', creator, {}, true],
    ['creator of another project', { kind: 'creator', creatorId: 'c2' }, {}, 'not_your_project'],
    [
      'creator, unpaid order',
      creator,
      { orderPaymentStatus: PaymentStatus.Pending },
      'order_not_paid',
    ],
    ['creator, no order yet', creator, { orderPaymentStatus: null }, 'order_not_paid'],
    [
      'creator, refunded order',
      creator,
      { orderPaymentStatus: PaymentStatus.Refunded },
      'order_not_paid',
    ],
    ['creator, no consent', creator, { hasConsent: false }, 'no_consent'],
    [
      'creator, superseded file',
      creator,
      { accessState: MaterialAccessState.Superseded },
      'not_available',
    ],
    [
      'creator, project cancelled (GR-24)',
      creator,
      { accessState: MaterialAccessState.Revoked },
      'not_available',
    ],
    [
      'participant, own file after the project was cancelled',
      { kind: 'participant', participantId: 'p1' },
      { accessState: MaterialAccessState.Revoked },
      true,
    ],
    [
      'participant, own file before payment',
      { kind: 'participant', participantId: 'p1' },
      { orderPaymentStatus: null, accessState: MaterialAccessState.PendingPayment },
      true,
    ],
    ['another participant', { kind: 'participant', participantId: 'p2' }, {}, 'not_your_material'],
    ['admin', { kind: 'admin', userId: 'a1' }, { orderPaymentStatus: null }, true],
    [
      'admin, unverified upload',
      { kind: 'admin', userId: 'a1' },
      { verified: false },
      'not_available',
    ],
    [
      'another creator, deleted file: ownership is checked first',
      { kind: 'creator', creatorId: 'c2' },
      { deleted: true },
      'not_your_project',
    ],
    [
      'another participant, unverified file: ownership is checked first',
      { kind: 'participant', participantId: 'p2' },
      { verified: false },
      'not_your_material',
    ],
    ['anyone, deleted file', { kind: 'admin', userId: 'a1' }, { deleted: true }, 'not_available'],
    // GR-39: unscanned and infected files are closed to every actor, the uploader and admin included.
    ...(['creator', 'participant', 'admin'] as const).flatMap(
      (kind): [string, MediaActor, Partial<MaterialAccessFacts>, string][] => {
        const actor: MediaActor =
          kind === 'creator'
            ? creator
            : kind === 'participant'
              ? { kind, participantId: 'p1' }
              : { kind, userId: 'a1' };
        return [
          [
            `${kind}, file waiting for the malware scan`,
            actor,
            { accessState: MaterialAccessState.PendingScan },
            'scan_pending',
          ],
          [
            `${kind}, infected file`,
            actor,
            { accessState: MaterialAccessState.Infected },
            'not_available',
          ],
          [
            `${kind}, infected and soft-deleted`,
            actor,
            { accessState: MaterialAccessState.Infected, deleted: true },
            'not_available',
          ],
        ];
      },
    ),
  ])('%s', (_name, actor, facts, expected) => {
    const decision = canDownload(actor, { ...paidMaterial, ...facts });
    if (expected === true) expect(decision).toEqual({ allowed: true });
    else expect(decision).toEqual({ allowed: false, reason: expected });
  });
});
