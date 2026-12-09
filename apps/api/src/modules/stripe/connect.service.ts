import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { Creator } from '../creators/creator.entity';
import { EmailService } from '../emails/email.service';
import { User } from '../users/entities/user.entity';
import { isStripeReady, requirementsDue } from './readiness';
import { type ConnectAccount, StripeGateway } from './stripe.gateway';
import { STRIPE_CONFIG, type StripeConfig } from './stripe.config';

/** Studio pages Stripe sends the creator back to (apps/web). */
export const STRIPE_RETURN_PATH = '/studio/stripe/return';
export const STRIPE_REFRESH_PATH = '/studio/stripe/refresh';
export const STRIPE_MANAGE_PATH = '/studio/payouts';

/** C-E05 goes out at most once per 24 h per creator. */
export const ACTION_REQUIRED_EMAIL_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface ConnectStatus {
  connected: boolean;
  stripeReady: boolean;
  requirementsDue: string[];
}

interface CreatorStripeRow {
  id: string;
  userId: string;
  stripeAccountId: string | null;
  stripeReady: boolean;
  stripeRequirementsDue: string[];
  stripeRequirementsEmailedAt: Date | null;
}

/**
 * Stripe Connect Express onboarding and readiness (GR-8). Creators get one
 * Express account (US, transfers capability); `stripe_ready` gates publishing
 * (GR-5) and is refreshed on return from onboarding and on account.updated.
 */
@Injectable()
export class ConnectService {
  private readonly logger = new Logger(ConnectService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly stripe: StripeGateway,
    private readonly emails: EmailService,
    @Inject(STRIPE_CONFIG) private readonly config: StripeConfig,
  ) {}

  /**
   * Returns a fresh onboarding link, creating the Express account first if the
   * creator has none. The creator row is locked while the account is created,
   * and Stripe gets an idempotency key, so concurrent or retried calls make one account.
   */
  async start(creatorId: string): Promise<{ url: string }> {
    const accountId = await this.db.transaction(async (em) => {
      const creator = await this.lockCreator(em, creatorId);
      if (creator.stripeAccountId) return creator.stripeAccountId;

      const user = await em.findOneByOrFail(User, { id: creator.userId });
      const account = await this.stripe.createExpressAccount({
        creatorId,
        email: user.email,
        country: this.config.connectCountry,
        idempotencyKey: `creator:${creatorId}:connect-account`,
      });
      await em.update(Creator, creatorId, { stripeAccountId: account.id });
      this.logger.log(`Created Stripe account for creator ${creatorId}`);
      return account.id;
    });
    return this.onboardingLink(accountId);
  }

  /** Account Links are single use and expire; the refresh page asks for a new one. */
  async refreshLink(creatorId: string): Promise<{ url: string }> {
    const creator = await this.findCreator(creatorId);
    if (!creator.stripeAccountId) return this.start(creatorId);
    return this.onboardingLink(creator.stripeAccountId);
  }

  /** Called by the return page: re-reads the account from Stripe and stores readiness. */
  async sync(creatorId: string): Promise<ConnectStatus> {
    const creator = await this.findCreator(creatorId);
    if (!creator.stripeAccountId)
      return { connected: false, stripeReady: false, requirementsDue: [] };
    const account = await this.stripe.retrieveAccount(creator.stripeAccountId);
    return this.applyAccount(account);
  }

  async status(creatorId: string): Promise<ConnectStatus> {
    const creator = await this.findCreator(creatorId);
    return {
      connected: creator.stripeAccountId !== null,
      stripeReady: creator.stripeReady,
      requirementsDue: creator.stripeRequirementsDue,
    };
  }

  /** Express dashboard login link (C11). Only for a creator who finished onboarding. */
  async dashboardLink(creatorId: string): Promise<{ url: string }> {
    const creator = await this.findCreator(creatorId);
    if (!creator.stripeAccountId) {
      throw new NotFoundException({
        error: 'stripe_not_connected',
        message: 'Connect Stripe first',
      });
    }
    // Stripe only issues Express login links once the details are submitted.
    const account = await this.stripe.retrieveAccount(creator.stripeAccountId);
    if (!account.detailsSubmitted) {
      throw new ConflictException({
        error: 'stripe_onboarding_incomplete',
        message: 'Finish Stripe onboarding first',
      });
    }
    return this.stripe.createDashboardLink(creator.stripeAccountId);
  }

  /**
   * Stores readiness and requirements for the creator who owns the account.
   * Used by sync and by the account.updated webhook (GR-15 routes it here).
   * Sends C-E05 when Stripe needs action, at most once per 24 h.
   */
  async applyAccount(account: ConnectAccount, now = new Date()): Promise<ConnectStatus> {
    const ready = isStripeReady(account);
    const due = requirementsDue(account);

    const result = await this.db.transaction(async (em) => {
      const row = await em
        .createQueryBuilder(Creator, 'c')
        .setLock('pessimistic_write')
        .select(['c.id', 'c.userId', 'c.stripeAccountId', 'c.stripeReady'])
        .addSelect(['c.stripeRequirementsDue', 'c.stripeRequirementsEmailedAt'])
        .where('c.stripeAccountId = :id', { id: account.id })
        .getOne();
      if (!row) return null;
      const creator = row as unknown as CreatorStripeRow;

      const last = creator.stripeRequirementsEmailedAt;
      const shouldEmail =
        due.length > 0 &&
        (!last || now.getTime() - last.getTime() >= ACTION_REQUIRED_EMAIL_INTERVAL_MS);

      await em.update(Creator, creator.id, {
        stripeReady: ready,
        stripeRequirementsDue: due,
        ...(shouldEmail ? { stripeRequirementsEmailedAt: now } : {}),
      });
      if (creator.stripeReady !== ready) {
        this.logger.log(`Creator ${creator.id} stripe_ready=${ready}`);
      }
      return { creator, shouldEmail };
    });

    if (!result) {
      // An account we don't know (deleted creator, another environment). Nothing to update.
      this.logger.warn(`account.updated for an unknown Stripe account`);
      return { connected: false, stripeReady: false, requirementsDue: [] };
    }
    if (result.shouldEmail) await this.sendActionRequired(result.creator, now);
    return { connected: true, stripeReady: ready, requirementsDue: due };
  }

  private async sendActionRequired(creator: CreatorStripeRow, now: Date): Promise<void> {
    const user = await this.db.getRepository(User).findOneByOrFail({ id: creator.userId });
    await this.emails.send({
      template: 'C-E05',
      to: user.email,
      idempotencyKey: `creator:${creator.id}:C-E05:${now.toISOString()}`,
      data: { manageUrl: this.emails.webUrl(STRIPE_MANAGE_PATH) },
    });
  }

  private async onboardingLink(accountId: string): Promise<{ url: string }> {
    const link = await this.stripe.createOnboardingLink(accountId, {
      refreshUrl: this.emails.webUrl(STRIPE_REFRESH_PATH),
      returnUrl: this.emails.webUrl(STRIPE_RETURN_PATH),
    });
    return { url: link.url };
  }

  private async lockCreator(em: EntityManager, creatorId: string): Promise<CreatorStripeRow> {
    const creator = await em
      .createQueryBuilder(Creator, 'c')
      .setLock('pessimistic_write')
      .select(['c.id', 'c.userId', 'c.stripeAccountId', 'c.stripeReady'])
      .where('c.id = :creatorId', { creatorId })
      .getOne();
    if (!creator) throw new NotFoundException('Creator not found');
    return creator as unknown as CreatorStripeRow;
  }

  private async findCreator(creatorId: string): Promise<CreatorStripeRow> {
    const creator = await this.db
      .getRepository(Creator)
      .createQueryBuilder('c')
      .select(['c.id', 'c.userId', 'c.stripeAccountId', 'c.stripeReady'])
      .addSelect(['c.stripeRequirementsDue', 'c.stripeRequirementsEmailedAt'])
      .where('c.id = :creatorId', { creatorId })
      .getOne();
    if (!creator) throw new NotFoundException('Creator not found');
    return creator as unknown as CreatorStripeRow;
  }
}
