import { ServiceUnavailableException } from '@nestjs/common';
import Stripe from 'stripe';
import type { StripeConfig } from './stripe.config';

/** The parts of a Stripe connected account GuestRole uses. */
export interface ConnectAccount {
  id: string;
  detailsSubmitted: boolean;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  /** Status of the `transfers` capability: active, inactive, pending, or null when not requested. */
  transfers: string | null;
  currentlyDue: string[];
  pastDue: string[];
  disabledReason: string | null;
}

export function toConnectAccount(account: Stripe.Account): ConnectAccount {
  return {
    id: account.id,
    detailsSubmitted: Boolean(account.details_submitted),
    chargesEnabled: Boolean(account.charges_enabled),
    payoutsEnabled: Boolean(account.payouts_enabled),
    transfers: account.capabilities?.transfers ?? null,
    currentlyDue: account.requirements?.currently_due ?? [],
    pastDue: account.requirements?.past_due ?? [],
    disabledReason: account.requirements?.disabled_reason ?? null,
  };
}

export interface CreateAccountInput {
  creatorId: string;
  email: string;
  country: string;
  /** Stripe idempotency key, so a retried request never makes a second account. */
  idempotencyKey: string;
}

export interface CheckoutSessionInput {
  orderId: string;
  amountCents: number;
  currency: string;
  productName: string;
  customerEmail: string;
  expiresAt: Date;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutSession {
  id: string;
  url: string | null;
  /** open, complete or expired. */
  status: string | null;
  paymentStatus: string;
  expiresAt: Date;
}

export function toCheckoutSession(session: Stripe.Checkout.Session): CheckoutSession {
  return {
    id: session.id,
    url: session.url,
    status: session.status,
    paymentStatus: session.payment_status,
    expiresAt: new Date(session.expires_at * 1000),
  };
}

/** What Stripe holds for one payment, for the ledger reconcile (GR-26). Integer minor units. */
export interface ChargeSummary {
  chargeId: string | null;
  currency: string;
  amountCents: number;
  /** Refunds created on the charge, pending ones included. */
  refundedCents: number;
  /** Actual fee from the balance transaction; null until Stripe settles it. */
  feeCents: number | null;
  /** A dispute was opened on the charge. */
  disputed: boolean;
}

/** A transfer of creator earnings to their connected account (GR-40, separate charges and transfers). */
export interface TransferInput {
  destination: string;
  amountCents: number;
  currency: string;
  /** `payout:{payoutId}`: the payout this transfer pays, also used to find it again after a lost response. */
  transferGroup: string;
  idempotencyKey: string;
  metadata: Record<string, string>;
}

export interface Transfer {
  id: string;
  amountCents: number;
  currency: string;
  destination: string;
  reversed: boolean;
}

/**
 * Stripe calls behind one seam. The SDK implementation is the only place that
 * talks to Stripe; tests swap in a fake (no network, no keys).
 */
export abstract class StripeGateway {
  abstract createExpressAccount(input: CreateAccountInput): Promise<ConnectAccount>;
  abstract retrieveAccount(accountId: string): Promise<ConnectAccount>;
  abstract createOnboardingLink(
    accountId: string,
    urls: { refreshUrl: string; returnUrl: string },
  ): Promise<{ url: string; expiresAt: Date }>;
  abstract createDashboardLink(accountId: string): Promise<{ url: string }>;
  abstract createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSession>;
  abstract retrieveCheckoutSession(sessionId: string): Promise<CheckoutSession>;
  abstract expireCheckoutSession(sessionId: string): Promise<void>;
  /** Charge ID and the actual Stripe fee of a succeeded payment. */
  abstract retrievePaymentDetails(
    paymentIntentId: string,
  ): Promise<{ chargeId: string | null; feeCents: number | null }>;
  /** The charge behind a payment, for reconciling the ledger with Stripe. */
  abstract retrieveChargeSummary(paymentIntentId: string): Promise<ChargeSummary>;
  /**
   * Refund of `amountCents`, or of everything left when omitted. The idempotency key makes retries safe; Stripe
   * keeps keys for 24 hours, after which a repeat fails with `charge_already_refunded` instead.
   */
  abstract refundPayment(
    paymentIntentId: string,
    idempotencyKey: string,
    amountCents?: number,
  ): Promise<{ id: string; status: string | null }>;
  /** Moves money from the platform balance to a connected account. */
  abstract createTransfer(input: TransferInput): Promise<Transfer>;
  /** The transfer already made for a payout, if any. Needed because idempotency keys only last 24 hours. */
  abstract findTransferByGroup(transferGroup: string): Promise<Transfer | null>;
}

export class StripeSdkGateway extends StripeGateway {
  private client: Stripe | undefined;

  constructor(private readonly config: StripeConfig) {
    super();
  }

  /** One SDK instance; the API version is the one the installed SDK pins. */
  get stripe(): Stripe {
    if (!this.config.secretKey) {
      throw new ServiceUnavailableException({
        error: 'stripe_not_configured',
        message: 'Payments are not configured on this server',
      });
    }
    this.client ??= new Stripe(this.config.secretKey, {
      maxNetworkRetries: 2,
      appInfo: { name: 'GuestRole' },
    });
    return this.client;
  }

  async createExpressAccount(input: CreateAccountInput): Promise<ConnectAccount> {
    const account = await this.stripe.accounts.create(
      {
        type: 'express',
        country: input.country,
        email: input.email,
        capabilities: { transfers: { requested: true } },
        metadata: { creator_id: input.creatorId },
      },
      { idempotencyKey: input.idempotencyKey },
    );
    return toConnectAccount(account);
  }

  async retrieveAccount(accountId: string): Promise<ConnectAccount> {
    return toConnectAccount(await this.stripe.accounts.retrieve(accountId));
  }

  async createOnboardingLink(
    accountId: string,
    urls: { refreshUrl: string; returnUrl: string },
  ): Promise<{ url: string; expiresAt: Date }> {
    const link = await this.stripe.accountLinks.create({
      account: accountId,
      type: 'account_onboarding',
      refresh_url: urls.refreshUrl,
      return_url: urls.returnUrl,
    });
    return { url: link.url, expiresAt: new Date(link.expires_at * 1000) };
  }

  async createDashboardLink(accountId: string): Promise<{ url: string }> {
    const link = await this.stripe.accounts.createLoginLink(accountId);
    return { url: link.url };
  }

  /**
   * Separate charges and transfers (decision 0001): the charge lands on the
   * platform, transfer_group ties the later transfer to the order. The order
   * ID is the idempotency key, so a retry never makes a second session.
   */
  async createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSession> {
    const session = await this.stripe.checkout.sessions.create(
      {
        mode: 'payment',
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: input.currency,
              unit_amount: input.amountCents,
              product_data: { name: input.productName },
            },
          },
        ],
        customer_email: input.customerEmail,
        client_reference_id: input.orderId,
        metadata: { order_id: input.orderId },
        payment_intent_data: {
          transfer_group: input.orderId,
          metadata: { order_id: input.orderId },
        },
        expires_at: Math.floor(input.expiresAt.getTime() / 1000),
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
      },
      { idempotencyKey: `order:${input.orderId}:checkout` },
    );
    return toCheckoutSession(session);
  }

  async retrieveCheckoutSession(sessionId: string): Promise<CheckoutSession> {
    return toCheckoutSession(await this.stripe.checkout.sessions.retrieve(sessionId));
  }

  async expireCheckoutSession(sessionId: string): Promise<void> {
    await this.stripe.checkout.sessions.expire(sessionId);
  }

  async retrievePaymentDetails(
    paymentIntentId: string,
  ): Promise<{ chargeId: string | null; feeCents: number | null }> {
    const pi = await this.stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ['latest_charge.balance_transaction'],
    });
    const charge = pi.latest_charge as Stripe.Charge | string | null;
    if (!charge || typeof charge === 'string') return { chargeId: charge ?? null, feeCents: null };
    const bt = charge.balance_transaction as Stripe.BalanceTransaction | string | null;
    return { chargeId: charge.id, feeCents: bt && typeof bt !== 'string' ? bt.fee : null };
  }

  async retrieveChargeSummary(paymentIntentId: string): Promise<ChargeSummary> {
    const pi = await this.stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ['latest_charge.balance_transaction'],
    });
    const charge = pi.latest_charge as Stripe.Charge | string | null;
    if (!charge || typeof charge === 'string') {
      // No charge yet (or not expanded): nothing captured.
      return {
        chargeId: charge ?? null,
        currency: pi.currency,
        amountCents: 0,
        refundedCents: 0,
        feeCents: null,
        disputed: false,
      };
    }
    const bt = charge.balance_transaction as Stripe.BalanceTransaction | string | null;
    return {
      chargeId: charge.id,
      currency: charge.currency,
      amountCents: charge.captured ? charge.amount : 0,
      refundedCents: charge.amount_refunded,
      feeCents: bt && typeof bt !== 'string' ? bt.fee : null,
      disputed: charge.disputed,
    };
  }

  async refundPayment(
    paymentIntentId: string,
    idempotencyKey: string,
    amountCents?: number,
  ): Promise<{ id: string; status: string | null }> {
    const refund = await this.stripe.refunds.create(
      {
        payment_intent: paymentIntentId,
        reason: 'requested_by_customer',
        ...(amountCents === undefined ? {} : { amount: amountCents }),
      },
      { idempotencyKey },
    );
    return { id: refund.id, status: refund.status };
  }

  async createTransfer(input: TransferInput): Promise<Transfer> {
    const transfer = await this.stripe.transfers.create(
      {
        amount: input.amountCents,
        currency: input.currency,
        destination: input.destination,
        transfer_group: input.transferGroup,
        metadata: input.metadata,
      },
      { idempotencyKey: input.idempotencyKey },
    );
    return toTransfer(transfer);
  }

  async findTransferByGroup(transferGroup: string): Promise<Transfer | null> {
    const page = await this.stripe.transfers.list({ transfer_group: transferGroup, limit: 1 });
    return page.data[0] ? toTransfer(page.data[0]) : null;
  }
}

function toTransfer(t: Stripe.Transfer): Transfer {
  return {
    id: t.id,
    amountCents: t.amount,
    currency: t.currency,
    destination: typeof t.destination === 'string' ? t.destination : (t.destination?.id ?? ''),
    reversed: t.reversed,
  };
}
