import { describe, expect, it } from 'vitest';
import { inLedger, type LedgerOrderInput, ledgerLine, ledgerTotals } from './ledger';

const order = (o: Partial<LedgerOrderInput> = {}): LedgerOrderInput => ({
  grossCents: 2500,
  commissionCents: 250,
  stripeFeeCents: 103,
  refundedCents: 0,
  currency: 'usd',
  paymentStatus: 'paid',
  payoutStatus: 'pending',
  needsRefund: false,
  refundStatus: null,
  ...o,
});

const identity = (l: ReturnType<typeof ledgerLine>) =>
  l.grossCents - l.commissionCents - l.feeCents - l.refundCents - l.disputeCents;

describe('ledger', () => {
  it('a paid order earns gross − 10% commission − the actual Stripe fee', () => {
    const l = ledgerLine(order());
    expect(l).toMatchObject({
      state: 'earning',
      bucket: 'pending',
      netCents: 2147,
      feePending: false,
    });
    expect(identity(l)).toBe(l.netCents);
  });

  it('an unknown fee counts as 0 and is flagged', () => {
    const l = ledgerLine(order({ stripeFeeCents: null }));
    expect(l).toMatchObject({ netCents: 2250, feeCents: 0, feePending: true });
  });

  it('refunds: whole order, no commission or fee for the creator, net 0', () => {
    for (const o of [
      order({ paymentStatus: 'refunded', refundedCents: 2500 }),
      order({ refundStatus: 'pending' }),
      order({ refundStatus: 'requested' }),
      order({ refundedCents: 2500, refundStatus: 'succeeded' }),
    ]) {
      const l = ledgerLine(o);
      expect(l.netCents).toBe(0);
      expect(l.refundCents).toBe(2500);
      expect(identity(l)).toBe(0);
    }
    expect(ledgerLine(order({ refundStatus: 'pending' })).state).toBe('refunding');
    expect(ledgerLine(order({ paymentStatus: 'refunded', refundedCents: 2500 })).state).toBe(
      'refunded',
    );
    // A failed refund attempt the admin hasn't resolved still reads as earning.
    expect(ledgerLine(order({ refundStatus: 'failed' })).state).toBe('earning');
  });

  it('an admin partial refund keeps the order earning, less the refunded part', () => {
    for (const refundStatus of ['pending', 'requested', 'succeeded']) {
      const l = ledgerLine(
        order({
          refundStatus,
          refundReason: 'admin',
          refundAmountCents: 500,
          refundedCents: refundStatus === 'succeeded' ? 500 : 0,
        }),
      );
      expect(l).toMatchObject({ state: 'earning', refundCents: 500, netCents: 2147 - 500 });
      expect(identity(l)).toBe(l.netCents);
    }
    // A full admin refund, or a failed partial one, follows the usual rules.
    expect(
      ledgerLine(order({ refundStatus: 'pending', refundReason: 'admin', refundAmountCents: 2500 }))
        .state,
    ).toBe('refunding');
    expect(
      ledgerLine(order({ refundStatus: 'failed', refundReason: 'admin', refundAmountCents: 500 })),
    ).toMatchObject({ state: 'earning', refundCents: 0, netCents: 2147 });
  });

  it('disputes: the disputed amount is held out of net', () => {
    const l = ledgerLine(order({ paymentStatus: 'disputed' }));
    expect(l).toMatchObject({ state: 'disputed', disputeCents: 2500, netCents: 0 });
    expect(identity(l)).toBe(0);
  });

  it('never-charged orders and late payments are not the creator’s', () => {
    expect(inLedger({ paymentStatus: 'pending', needsRefund: false })).toBe(false);
    expect(inLedger({ paymentStatus: 'expired', needsRefund: false })).toBe(false);
    expect(inLedger({ paymentStatus: 'paid', needsRefund: true })).toBe(false);
    expect(inLedger({ paymentStatus: 'refunded', needsRefund: false })).toBe(true);
  });

  it('totals reconcile per currency and split net by payout state', () => {
    const lines = [
      order({ payoutStatus: 'pending' }),
      order({ payoutStatus: 'eligible' }),
      order({ payoutStatus: 'paid', grossCents: 1001, commissionCents: 100, stripeFeeCents: 59 }),
      order({ payoutStatus: 'held' }),
      order({ paymentStatus: 'refunded', refundedCents: 2500 }),
      order({ paymentStatus: 'disputed' }),
      order({ currency: 'eur', stripeFeeCents: null }),
    ].map((o) => ({ ...ledgerLine(o), currency: o.currency }));
    const [usd, eur] = ledgerTotals(lines);
    expect(usd).toMatchObject({
      currency: 'usd',
      orders: 6,
      grossCents: 2500 * 5 + 1001,
      commissionCents: 250 * 3 + 100,
      feeCents: 103 * 3 + 59,
      refundCents: 2500,
      disputeCents: 2500,
      pendingCents: 2147,
      eligibleCents: 2147,
      paidCents: 842,
      heldCents: 2147,
    });
    expect(usd.netCents).toBe(
      usd.grossCents - usd.commissionCents - usd.feeCents - usd.refundCents - usd.disputeCents,
    );
    expect(usd.pendingCents + usd.eligibleCents + usd.paidCents + usd.heldCents).toBe(usd.netCents);
    expect(eur).toMatchObject({ orders: 1, netCents: 2250, feesPending: 1 });
    for (const t of [usd, eur])
      for (const v of Object.values(t))
        if (typeof v === 'number') expect(Number.isInteger(v)).toBe(true);
  });
});
