import { vi } from 'vitest';
import type {
  ChargeSummary,
  CheckoutSession,
  CheckoutSessionInput,
  ConnectAccount,
  StripeGateway,
  Transfer,
} from '../src/modules/stripe/stripe.gateway';
import { uniq } from './fixtures';

/** In-memory Stripe: no network, no keys. Accounts start in onboarding. */
export class FakeStripe {
  accounts = new Map<string, ConnectAccount>();
  created = 0;

  sessions = new Map<string, CheckoutSession & { input: CheckoutSessionInput }>();
  /** Set to make the next createCheckoutSession call fail. */
  failNextSession = false;
  expired: string[] = [];

  refunds: { paymentIntentId: string; idempotencyKey: string; amountCents?: number }[] = [];
  /** Like Stripe: one refund per idempotency key, whatever the number of calls. */
  refundIds = new Map<string, string>();
  /** Set to make the next N refundPayment calls fail (Stripe down). */
  failRefunds = 0;
  /** Stripe fee returned for every payment. */
  feeCents = 88;
  /** Charges by payment intent, for the ledger reconcile. Add one with `charge()`. */
  charges = new Map<string, ChargeSummary>();

  /** Transfers to connected accounts (GR-40), like Stripe: one per idempotency key while the key lives. */
  transfers: (Transfer & { transferGroup: string; idempotencyKey: string })[] = [];
  transferKeys = new Map<string, Transfer>();
  /** The next N createTransfer calls fail before Stripe sees them (network, 5xx). */
  failTransfers = 0;
  /** The next N createTransfer calls make the transfer, then the response is lost. */
  loseTransferResponses = 0;
  /** Every createTransfer call is refused with this Stripe error while set. */
  rejectTransfers: { type: string; code?: string; message: string } | null = null;
  /** Milliseconds each createTransfer takes, so concurrent runners overlap. */
  transferDelayMs = 0;

  /** Stripe took a payment: the charge the webhook's payment intent points to. */
  charge(paymentIntentId: string, amountCents: number, currency = 'usd') {
    this.charges.set(paymentIntentId, {
      chargeId: `ch_for_${paymentIntentId}`,
      currency,
      amountCents,
      refundedCents: 0,
      feeCents: this.feeCents,
      disputed: false,
    });
  }

  /** A dispute was opened on the charge. */
  dispute(paymentIntentId: string) {
    this.charges.get(paymentIntentId)!.disputed = true;
  }

  install(gateway: StripeGateway) {
    vi.spyOn(gateway, 'retrievePaymentDetails').mockImplementation(async (pi) => ({
      chargeId: `ch_for_${pi}`,
      feeCents: this.feeCents,
    }));
    vi.spyOn(gateway, 'retrieveChargeSummary').mockImplementation(async (pi) => {
      const charge = this.charges.get(pi);
      if (!charge) throw new Error(`No such payment_intent: '${pi}'`);
      return { ...charge };
    });
    vi.spyOn(gateway, 'refundPayment').mockImplementation(
      async (paymentIntentId, idempotencyKey, amountCents) => {
        if (this.failRefunds > 0) {
          this.failRefunds--;
          throw new Error('Stripe is down');
        }
        const known = this.refundIds.get(idempotencyKey);
        if (known) return { id: known, status: 'succeeded' };
        this.refunds.push({
          paymentIntentId,
          idempotencyKey,
          ...(amountCents === undefined ? {} : { amountCents }),
        });
        const id = uniq('re_');
        this.refundIds.set(idempotencyKey, id);
        const charge = this.charges.get(paymentIntentId);
        if (charge) {
          charge.refundedCents += amountCents ?? charge.amountCents - charge.refundedCents;
        }
        return { id, status: 'succeeded' };
      },
    );
    vi.spyOn(gateway, 'createTransfer').mockImplementation(async (input) => {
      if (this.transferDelayMs) await new Promise((r) => setTimeout(r, this.transferDelayMs));
      if (this.rejectTransfers) {
        throw Object.assign(new Error(this.rejectTransfers.message), this.rejectTransfers);
      }
      if (this.failTransfers > 0) {
        this.failTransfers--;
        throw Object.assign(new Error('An error occurred with our connection to Stripe.'), {
          type: 'StripeConnectionError',
        });
      }
      const known = this.transferKeys.get(input.idempotencyKey);
      if (known) return { ...known };
      const transfer: Transfer = {
        id: uniq('tr_'),
        amountCents: input.amountCents,
        currency: input.currency,
        destination: input.destination,
        reversed: false,
      };
      this.transfers.push({
        ...transfer,
        transferGroup: input.transferGroup,
        idempotencyKey: input.idempotencyKey,
      });
      this.transferKeys.set(input.idempotencyKey, transfer);
      if (this.loseTransferResponses > 0) {
        this.loseTransferResponses--;
        throw Object.assign(new Error('Request timed out'), { type: 'StripeConnectionError' });
      }
      return { ...transfer };
    });
    vi.spyOn(gateway, 'findTransferByGroup').mockImplementation(async (group) => {
      const found = this.transfers.find((t) => t.transferGroup === group);
      return found
        ? {
            id: found.id,
            amountCents: found.amountCents,
            currency: found.currency,
            destination: found.destination,
            reversed: found.reversed,
          }
        : null;
    });
    vi.spyOn(gateway, 'createCheckoutSession').mockImplementation(async (input) => {
      if (this.failNextSession) {
        this.failNextSession = false;
        throw new Error('Stripe is down');
      }
      const id = uniq('cs_test_');
      const session = {
        id,
        url: `https://checkout.stripe.test/c/pay/${id}`,
        status: 'open',
        paymentStatus: 'unpaid',
        expiresAt: input.expiresAt,
        input,
      };
      this.sessions.set(id, session);
      return session;
    });
    vi.spyOn(gateway, 'retrieveCheckoutSession').mockImplementation(async (id) => {
      const session = this.sessions.get(id);
      if (!session) throw new Error('No such session');
      return session;
    });
    vi.spyOn(gateway, 'expireCheckoutSession').mockImplementation(async (id) => {
      const session = this.sessions.get(id);
      // Like Stripe: a paid (complete) session can't be expired.
      if (session?.status === 'complete') {
        throw new Error('Only Checkout Sessions with a status in [open] can be expired.');
      }
      if (session && session.status === 'open') session.status = 'expired';
      this.expired.push(id);
    });
    vi.spyOn(gateway, 'createExpressAccount').mockImplementation(async () => {
      // Simulate Stripe latency so concurrent starts overlap.
      await new Promise((r) => setTimeout(r, 30));
      this.created++;
      const account: ConnectAccount = {
        id: uniq('acct_'),
        detailsSubmitted: false,
        chargesEnabled: false,
        payoutsEnabled: false,
        transfers: 'inactive',
        currentlyDue: ['external_account'],
        pastDue: [],
        disabledReason: null,
      };
      this.accounts.set(account.id, account);
      return account;
    });
    vi.spyOn(gateway, 'retrieveAccount').mockImplementation(async (id) => {
      const account = this.accounts.get(id);
      if (!account) throw new Error('No such account');
      return account;
    });
    vi.spyOn(gateway, 'createOnboardingLink').mockImplementation(async (id, urls) => ({
      url: `https://connect.stripe.test/setup/${id}?return=${encodeURIComponent(urls.returnUrl)}`,
      expiresAt: new Date(Date.now() + 300_000),
    }));
    vi.spyOn(gateway, 'createDashboardLink').mockImplementation(async (id) => ({
      url: `https://connect.stripe.test/express/${id}`,
    }));
  }

  complete(id: string) {
    const account = this.accounts.get(id)!;
    Object.assign(account, {
      detailsSubmitted: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      transfers: 'active',
      currentlyDue: [],
    });
    return account;
  }
}
