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
}
