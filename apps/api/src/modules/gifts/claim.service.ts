import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  GIFT_CLAIM_CODE_MAX_ATTEMPTS,
  GIFT_CLAIM_CODE_TTL_SECONDS,
  GIFT_CLAIM_CODES_PER_HOUR,
  GiftClaimStatus,
  PaymentStatus,
  ProjectStatus,
} from '@guestrole/shared';
import { DataSource, type EntityManager, IsNull } from 'typeorm';
import { hashToken } from '../auth/action-tokens.service';
import { Creator } from '../creators/creator.entity';
import { EMAIL_CONFIG, type EmailConfig } from '../emails/email.config';
import { EmailService } from '../emails/email.service';
import { OrderEvent, recordEvent } from '../events/domain-events';
import { Order } from '../orders/entities/order.entity';
import { Participant } from '../orders/entities/participant.entity';
import { CastLinkService } from '../participant-access/cast-link.service';
import { consentRequirements, slotsForRole } from '../participants/completeness';
import { Project } from '../projects/entities/project.entity';
import { Role } from '../roles/entities/role.entity';
import { PublicImagesService } from '../storage/public-images.service';
import { GiftClaimVerification } from './entities/gift-claim-verification.entity';
import { Gift } from './entities/gift.entity';
import { claimPath, GIFT_TOKENS_CONFIG, type GiftTokensConfig } from './gift-tokens';
import { type MysteryCard, recipientSafeRole } from './secrecy';

/**
 * F08 states. A revoked or reissued link that no longer matches any gift answers 404 `link_invalid` instead:
 * the page shows "This gift link is no longer valid" (G09 copy) for both.
 */
export type ClaimState = 'valid' | 'claimed' | 'expired' | 'declined' | 'revoked' | 'cancelled';

/** `GET /api/claim/:token`. Never the role: only the mystery card (secrecy.ts). */
export interface ClaimView {
  state: ClaimState;
  /** The name the buyer gave, for "Sam, you have a mystery gift". */
  recipientName: string | null;
  /** The buyer's name and note. */
  from: string | null;
  message: string | null;
  claimExpiresAt: string | null;
  /** Only while the gift can be claimed. */
  card: MysteryCard | null;
  supportEmail: string;
}

export interface ClaimStartResult {
  sent: true;
  /** When the code and link stop working. */
  expiresAt: string;
}

export interface ClaimVerifyResult {
  /** The recipient's private casting page (GR-53): F04 gift variant continues there. Also sent in G07. */
  castToken: string;
  castPath: string;
}

interface Loaded {
  gift: Gift;
  order: Order;
  role: Role;
  project: Project;
}

const CLAIMABLE_PROJECTS: readonly ProjectStatus[] = [
  ProjectStatus.CastingOpen,
  ProjectStatus.InProduction,
];

const NOT_CLAIMABLE: Record<Exclude<ClaimState, 'valid'>, { error: string; message: string }> = {
  claimed: { error: 'already_claimed', message: 'This gift has already been claimed.' },
  expired: { error: 'claim_expired', message: 'This gift link has expired.' },
  declined: { error: 'gift_declined', message: 'This gift was declined.' },
  revoked: { error: 'gift_revoked', message: 'This gift link is no longer valid.' },
  cancelled: { error: 'gift_cancelled', message: 'This project was cancelled.' },
};

/**
 * The recipient's side of a mystery gift (GR-30). The claim link is shareable (the buyer has it too), so it only
 * shows the mystery card and starts email verification. Verifying claims the gift once, atomically, and hands
 * back a private cast link: consent, photos and submit happen there (CastService), never on the claim link.
 */
@Injectable()
export class ClaimService {
  private readonly logger = new Logger(ClaimService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly emails: EmailService,
    private readonly castLinks: CastLinkService,
    private readonly images: PublicImagesService,
    @Inject(EMAIL_CONFIG) private readonly emailConfig: EmailConfig,
    @Inject(GIFT_TOKENS_CONFIG) private readonly giftTokens: GiftTokensConfig,
  ) {}

  async view(rawToken: string, now = new Date()): Promise<ClaimView> {
    const loaded = await this.load(this.db.manager, rawToken);
    const state = claimState(loaded, now);
    const { gift, order, role, project } = loaded;
    return {
      state,
      recipientName: gift.recipientName,
      from: order.buyerName,
      message: gift.message,
      claimExpiresAt: gift.claimExpiresAt?.toISOString() ?? null,
      card: state === 'valid' ? await this.card(role, project) : null,
      supportEmail: this.emailConfig.supportEmail,
    };
  }

  /**
   * F08 "Continue": name and email, then G06 with a 6-digit code and a link. A new code replaces the previous
   * one. At most GIFT_CLAIM_CODES_PER_HOUR per gift, so guessing stays at a few dozen tries an hour.
   */
  async start(
    rawToken: string,
    input: { name: string; email: string },
    now = new Date(),
  ): Promise<ClaimStartResult> {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const linkToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + GIFT_CLAIM_CODE_TTL_SECONDS * 1000);

    const { verificationId, project } = await this.db.transaction(async (em) => {
      const loaded = await this.load(em, rawToken, true);
      assertClaimable(loaded, now);
      const { gift } = loaded;
      const [{ n }] = await em.query(
        `SELECT count(*)::int AS n FROM "gift_claim_verifications"
          WHERE "gift_id" = $1 AND "created_at" > $2`,
        [gift.id, new Date(now.getTime() - 3600_000)],
      );
      if (n >= GIFT_CLAIM_CODES_PER_HOUR) {
        throw new HttpException(
          {
            error: 'too_many_codes',
            message: 'Too many codes for this gift. Try again in an hour.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      await em.update(
        GiftClaimVerification,
        { giftId: gift.id, consumedAt: IsNull() },
        { consumedAt: now },
      );
      const saved = await em.save(GiftClaimVerification, {
        giftId: gift.id,
        name: input.name,
        email: input.email,
        codeHash: this.codeHash(gift.id, code),
        linkTokenHash: hashToken(linkToken),
        attempts: 0,
        expiresAt,
        consumedAt: null,
      });
      return { verificationId: saved.id, project: loaded.project };
    });

    // After commit: the code must exist before the email that carries it.
    const creator = await this.db.getRepository(Creator).findOneBy({ id: project.creatorId });
    await this.emails.send({
      template: 'G06',
      to: input.email,
      idempotencyKey: `gift-claim:${verificationId}:G06`,
      data: {
        project: project.title ?? 'a creator’s video',
        code,
        verifyUrl: this.emails.webUrl(`${claimPath(rawToken)}?v=${encodeURIComponent(linkToken)}`),
        minutes: Math.round(GIFT_CLAIM_CODE_TTL_SECONDS / 60),
        brand: creator ? { creatorName: creator.displayName } : undefined,
      },
    });
    return { sent: true, expiresAt: expiresAt.toISOString() };
  }

  /**
   * The code from G06, or the link token from its button. Claims the gift exactly once: the gift row is locked,
   * so of two devices verifying at the same moment one wins and the other gets 409 `already_claimed`.
   */
  async verify(
    rawToken: string,
    input: { code?: string; linkToken?: string },
    now = new Date(),
  ): Promise<ClaimVerifyResult> {
    const outcome = await this.db.transaction(async (em) => {
      const loaded = await this.load(em, rawToken, true);
      assertClaimable(loaded, now);
      const { gift, order } = loaded;

      const verification = await this.openVerification(em, gift.id, input.linkToken, now);
      if (!verification) return { ok: false as const, error: 'code_expired' };
      if (input.linkToken === undefined) {
        if (verification.attempts >= GIFT_CLAIM_CODE_MAX_ATTEMPTS) {
          return { ok: false as const, error: 'code_locked' };
        }
        if (!this.codeMatches(gift.id, input.code ?? '', verification.codeHash)) {
          const attempts = verification.attempts + 1;
          await em.update(GiftClaimVerification, verification.id, {
            attempts,
            ...(attempts >= GIFT_CLAIM_CODE_MAX_ATTEMPTS ? { consumedAt: now } : {}),
          });
          return {
            ok: false as const,
            error: attempts >= GIFT_CLAIM_CODE_MAX_ATTEMPTS ? 'code_locked' : 'code_invalid',
            attemptsLeft: GIFT_CLAIM_CODE_MAX_ATTEMPTS - attempts,
          };
        }
      }

      await em.update(
        GiftClaimVerification,
        { giftId: gift.id, consumedAt: IsNull() },
        { consumedAt: now },
      );
      const claimed = await em
        .createQueryBuilder()
        .update(Gift)
        .set({ claimStatus: GiftClaimStatus.Claimed, claimedAt: now })
        .where('id = :id AND claim_status = :unclaimed', {
          id: gift.id,
          unclaimed: GiftClaimStatus.Unclaimed,
        })
        .execute();
      if (!claimed.affected) throw new ConflictException(NOT_CLAIMABLE.claimed);
      const participant = await em.findOneByOrFail(Participant, { orderId: order.id });
      await em.update(Participant, participant.id, {
        name: verification.name,
        email: verification.email,
        emailVerifiedAt: now,
      });
      await recordEvent(em, OrderEvent.GiftClaimed, 'order', order.id, {
        giftId: gift.id,
        projectId: loaded.project.id,
      });
      const link = await this.castLinks.issue(participant.id, em);
      return { ok: true as const, castToken: link.token, castPath: link.path };
    });

    if (outcome.ok) return { castToken: outcome.castToken, castPath: outcome.castPath };
    // Wrong attempts are committed above, so a failed guess always counts.
    const messages: Record<string, string> = {
      code_invalid: 'That code is not right. Check the email and try again.',
      code_locked: 'Too many wrong codes. Ask for a new code.',
      code_expired: 'This code has expired. Ask for a new one.',
    };
    throw new HttpException(
      {
        error: outcome.error,
        message: messages[outcome.error],
        ...('attemptsLeft' in outcome ? { attemptsLeft: outcome.attemptsLeft } : {}),
      },
      outcome.error === 'code_invalid' ? HttpStatus.UNPROCESSABLE_ENTITY : HttpStatus.GONE,
    );
  }

  private async openVerification(
    em: EntityManager,
    giftId: string,
    linkToken: string | undefined,
    now: Date,
  ): Promise<GiftClaimVerification | null> {
    const qb = em
      .getRepository(GiftClaimVerification)
      .createQueryBuilder('v')
      .addSelect(['v.name', 'v.email', 'v.codeHash'])
      .setLock('pessimistic_write')
      .where('v.gift_id = :giftId AND v.consumed_at IS NULL AND v.expires_at > :now', {
        giftId,
        now,
      });
    if (linkToken !== undefined) {
      qb.andWhere('v.link_token_hash = :hash', { hash: hashToken(linkToken) });
    }
    return qb.orderBy('v.created_at', 'DESC').getOne();
  }

  private async card(role: Role, project: Project): Promise<MysteryCard> {
    const creator = await this.db.getRepository(Creator).findOneByOrFail({ id: project.creatorId });
    const artwork = await this.db
      .getRepository(Project)
      .createQueryBuilder('p')
      .select('p.id')
      .addSelect('p.artworkKey')
      .where('p.id = :id', { id: project.id })
      .getOne();
    return {
      project: {
        title: project.title,
        artworkUrl: this.images.url(artwork?.artworkKey ?? null),
        releaseEstimate: project.releaseEstimateCurrent,
        disclosures: {
          aiGeneration: project.disclosures?.aiGeneration === true,
          modelTraining: project.disclosures?.modelTraining === true,
        },
      },
      creator: { displayName: creator.displayName },
      role: recipientSafeRole(role),
      consentRequirements: consentRequirements(slotsForRole(role), project.disclosures ?? {}, {
        giftRecipient: true,
      }),
    };
  }

  /** The gift behind a claim token, with its order, role and project. 404 for anything unknown or unpaid. */
  private async load(em: EntityManager, rawToken: string, lock = false): Promise<Loaded> {
    const invalid = () =>
      new NotFoundException({ error: 'link_invalid', message: 'This gift link is not valid.' });
    if (!rawToken || rawToken.length > 100) throw invalid();
    const qb = em
      .getRepository(Gift)
      .createQueryBuilder('g')
      .addSelect(['g.recipientName', 'g.message'])
      .where('g.claim_token_hash = :hash', { hash: hashToken(rawToken) });
    if (lock) qb.setLock('pessimistic_write');
    const gift = await qb.getOne();
    if (!gift) throw invalid();
    const order = await em
      .getRepository(Order)
      .createQueryBuilder('o')
      .addSelect('o.buyerName')
      .where('o.id = :id', { id: gift.orderId })
      .getOne();
    // Before the payment is confirmed the link is not live (and was never sent).
    if (!order || !LIVE_OR_ENDED.includes(order.paymentStatus)) throw invalid();
    const role = await em.findOne(Role, { where: { id: order.roleId }, withDeleted: true });
    const project = role && (await em.findOneBy(Project, { id: role.projectId }));
    if (!role || !project) throw invalid();
    return { gift, order, role, project };
  }

  private codeHash(giftId: string, code: string): string {
    return createHmac('sha256', this.giftTokens.secret)
      .update(`guestrole:gift-claim-code:${giftId}:${code}`)
      .digest('hex');
  }

  private codeMatches(giftId: string, code: string, stored: string): boolean {
    if (!/^\d{6}$/.test(code)) return false;
    const a = Buffer.from(this.codeHash(giftId, code), 'hex');
    const b = Buffer.from(stored, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }
}

/** Orders whose gift link was live at some point: paid, or refunded or disputed later. */
const LIVE_OR_ENDED: readonly PaymentStatus[] = [
  PaymentStatus.Paid,
  PaymentStatus.Refunded,
  PaymentStatus.Disputed,
];

export function claimState({ gift, order, project }: Loaded, now: Date): ClaimState {
  if (order.paymentStatus !== PaymentStatus.Paid || order.needsRefund) return 'cancelled';
  if (project.status === ProjectStatus.Cancelled) return 'cancelled';
  if (gift.claimStatus === GiftClaimStatus.Claimed) return 'claimed';
  if (gift.claimStatus === GiftClaimStatus.Declined) return 'declined';
  if (gift.claimStatus === GiftClaimStatus.Revoked) return 'revoked';
  if (gift.claimStatus === GiftClaimStatus.Expired) return 'expired';
  if (!gift.claimExpiresAt || gift.claimExpiresAt <= now) return 'expired';
  // Released (or any other end) before the recipient claimed: too late to take part.
  if (!CLAIMABLE_PROJECTS.includes(project.status)) return 'expired';
  return 'valid';
}

function assertClaimable(loaded: Loaded, now: Date) {
  const state = claimState(loaded, now);
  if (state !== 'valid') throw new ConflictException(NOT_CLAIMABLE[state]);
}
