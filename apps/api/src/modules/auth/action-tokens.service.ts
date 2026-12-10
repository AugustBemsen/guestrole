import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { ActionTokenPurpose } from '@guestrole/shared';
import { type EntityManager, IsNull, MoreThan, Not, Repository } from 'typeorm';
import { ActionToken } from './entities/action-token.entity';

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/**
 * Expiring, optionally single-use tokens for links (verify email, reset
 * password, order view, participant draft…). The raw token goes into the link
 * once; only its SHA-256 is stored.
 */
@Injectable()
export class ActionTokensService {
  constructor(@InjectRepository(ActionToken) private readonly tokens: Repository<ActionToken>) {}

  /** Issues a token and returns the raw value (show it once, never store it). */
  async issue(
    purpose: ActionTokenPurpose,
    subjectId: string,
    ttlSeconds: number,
    em?: EntityManager,
  ): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const repo = em ? em.getRepository(ActionToken) : this.tokens;
    await repo.insert({ purpose, subjectId, tokenHash: hashToken(token), expiresAt });
    return { token, expiresAt };
  }

  /** The live (unexpired, unused, unrevoked) token for a raw value, or null. */
  async verify(purpose: ActionTokenPurpose, raw: string | undefined): Promise<ActionToken | null> {
    if (!raw) return null;
    return this.tokens.findOne({
      where: {
        purpose,
        tokenHash: hashToken(raw),
        expiresAt: MoreThan(new Date()),
        usedAt: IsNull(),
        revokedAt: IsNull(),
      },
    });
  }

  /** The token row for a raw value whatever its state (used, expired, revoked), or null. */
  lookup(purpose: ActionTokenPurpose, raw: string | undefined): Promise<ActionToken | null> {
    if (!raw) return Promise.resolve(null);
    return this.tokens.findOneBy({ purpose, tokenHash: hashToken(raw) });
  }

  /** How many tokens of a purpose were issued for a subject since a time (rate limits). */
  countIssuedSince(purpose: ActionTokenPurpose, subjectId: string, since: Date): Promise<number> {
    return this.tokens.countBy({ purpose, subjectId, createdAt: MoreThan(since) });
  }

  /**
   * Marks a single-use token used. Returns the token only if this call won the
   * race (UPDATE … WHERE used_at IS NULL), so a reused link fails.
   */
  async consume(
    purpose: ActionTokenPurpose,
    raw: string | undefined,
    em?: EntityManager,
  ): Promise<ActionToken | null> {
    if (!raw) return null;
    const repo = em ? em.getRepository(ActionToken) : this.tokens;
    const result = await repo
      .createQueryBuilder()
      .update(ActionToken)
      .set({ usedAt: () => 'now()' })
      .where('purpose = :purpose AND token_hash = :hash', { purpose, hash: hashToken(raw) })
      .andWhere('used_at IS NULL AND revoked_at IS NULL AND expires_at > now()')
      .returning(['id', 'subjectId', 'purpose', 'expiresAt'])
      .execute();
    const row = (
      result.raw as {
        id: string;
        subject_id: string;
        purpose: ActionTokenPurpose;
        expires_at: Date;
      }[]
    )[0];
    return row
      ? Object.assign(new ActionToken(), {
          id: row.id,
          subjectId: row.subject_id,
          purpose: row.purpose,
          expiresAt: row.expires_at,
        })
      : null;
  }

  /**
   * Revokes every token of a purpose for a subject (for example on password reset), used ones included, so a
   * recently rotated refresh token can't use the reuse grace window (AuthService.refresh) afterwards.
   */
  async revokeAll(
    purpose: ActionTokenPurpose,
    subjectId: string,
    em?: EntityManager,
  ): Promise<void> {
    const repo = em ? em.getRepository(ActionToken) : this.tokens;
    await repo.update({ purpose, subjectId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  /** Revokes a subject's already-used tokens of a purpose: they only matter for the refresh grace window. */
  async revokeUsed(purpose: ActionTokenPurpose, subjectId: string): Promise<void> {
    await this.tokens.update(
      { purpose, subjectId, usedAt: Not(IsNull()), revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
  }

  /** Revokes one token (logout). A revoked token never works again, not even in a grace window. */
  async revoke(purpose: ActionTokenPurpose, raw: string | undefined): Promise<void> {
    if (!raw) return;
    await this.tokens
      .createQueryBuilder()
      .update(ActionToken)
      .set({ revokedAt: () => 'now()' })
      .where('purpose = :purpose AND token_hash = :hash AND revoked_at IS NULL', {
        purpose,
        hash: hashToken(raw),
      })
      .execute();
  }
}
