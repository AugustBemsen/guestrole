import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { AVATAR_MAX_BYTES } from '@guestrole/shared';
import { DataSource, type EntityManager, Not, QueryFailedError } from 'typeorm';
import { EmailService } from '../emails/email.service';
import { PublicImagesService } from '../storage/public-images.service';
import { User } from '../users/entities/user.entity';
import { CreatorSlugHistory } from './creator-slug-history.entity';
import { Creator, type CreatorLink } from './creator.entity';
import type { UpdateProfileDto } from './profile.dto';
import { type SlugProblem, slugProblem } from './slug';

export interface CreatorProfile {
  id: string;
  slug: string | null;
  displayName: string;
  bio: string | null;
  links: CreatorLink[];
  avatarUrl: string | null;
  /** C06 done: the creator saved their profile at least once. */
  profileCompleted: boolean;
}

export type SlugAvailability =
  | { slug: string; available: true }
  | { slug: string; available: false; reason: SlugProblem | 'taken' };

const PG_UNIQUE_VIOLATION = '23505';

/** Creator profile and public slug (GR-7, screens C06 and C11). */
@Injectable()
export class ProfileService {
  private readonly logger = new Logger(ProfileService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly images: PublicImagesService,
    private readonly emails: EmailService,
  ) {}

  async get(creatorId: string): Promise<CreatorProfile> {
    const creator = await this.db
      .getRepository(Creator)
      .createQueryBuilder('c')
      .addSelect('c.avatarKey')
      .where('c.id = :creatorId', { creatorId })
      .getOne();
    if (!creator) throw new NotFoundException('Creator not found');
    return {
      id: creator.id,
      slug: creator.slug,
      displayName: creator.displayName,
      bio: creator.bio,
      links: creator.links,
      avatarUrl: this.images.url(creator.avatarKey),
      profileCompleted: Boolean(creator.profileCompletedAt),
    };
  }

  /** Live check for C06 (debounced by the client); save re-checks and the unique index decides. */
  async slugAvailability(creatorId: string, slug: string): Promise<SlugAvailability> {
    const problem = slugProblem(slug);
    if (problem) return { slug, available: false, reason: problem };
    return (await this.isFree(this.db.manager, creatorId, slug))
      ? { slug, available: true }
      : { slug, available: false, reason: 'taken' };
  }

  async update(creatorId: string, dto: UpdateProfileDto): Promise<CreatorProfile> {
    const problem = slugProblem(dto.slug);
    if (problem) {
      throw new UnprocessableEntityException({
        error: problem === 'reserved' ? 'slug_reserved' : 'slug_invalid',
        message:
          problem === 'reserved'
            ? 'That URL is reserved. Try another.'
            : 'Use 3 to 30 lowercase letters, digits or hyphens, starting with a letter.',
      });
    }
    let firstSave = false;
    try {
      await this.db.transaction(async (em) => {
        const creator = await em
          .getRepository(Creator)
          .createQueryBuilder('c')
          .setLock('pessimistic_write')
          .where('c.id = :creatorId', { creatorId })
          .getOne();
        if (!creator) throw new NotFoundException('Creator not found');
        if (!(await this.isFree(em, creatorId, dto.slug))) throw slugTaken();

        if (creator.slug && creator.slug !== dto.slug) {
          // The old URL keeps redirecting here and no one else can take it.
          await em
            .createQueryBuilder()
            .insert()
            .into(CreatorSlugHistory)
            .values({ oldSlug: creator.slug, creatorId })
            .orIgnore()
            .execute();
        }
        // Taking back one of your own old slugs: it is current again, not history.
        await em.delete(CreatorSlugHistory, { oldSlug: dto.slug, creatorId });

        firstSave = !creator.profileCompletedAt;
        await em.update(Creator, creatorId, {
          slug: dto.slug,
          displayName: dto.displayName,
          ...(dto.bio !== undefined ? { bio: dto.bio || null } : {}),
          ...(dto.links !== undefined ? { links: dto.links } : {}),
          ...(firstSave ? { profileCompletedAt: new Date() } : {}),
        });
      });
    } catch (err) {
      // Two creators saving the same slug at once: the unique index picks one.
      if (
        err instanceof QueryFailedError &&
        (err as { code?: string }).code === PG_UNIQUE_VIOLATION
      ) {
        throw slugTaken();
      }
      throw err;
    }
    if (firstSave) await this.sendWelcome(creatorId);
    return this.get(creatorId);
  }

  /** Signed upload for a new avatar into the public assets bucket. */
  avatarUpload(creatorId: string, mime: string, sizeBytes: number) {
    return this.images.signUpload(avatarPrefix(creatorId), mime, sizeBytes);
  }

  /** Checks the uploaded bytes, then makes it the avatar and deletes the old one. */
  async confirmAvatar(creatorId: string, key: string): Promise<CreatorProfile> {
    await this.images.verify(avatarPrefix(creatorId), key, AVATAR_MAX_BYTES);
    const before = await this.avatarKey(creatorId);
    await this.db.getRepository(Creator).update(creatorId, { avatarKey: key });
    if (before !== key) await this.images.remove(before, creatorId);
    return this.get(creatorId);
  }

  async removeAvatar(creatorId: string): Promise<CreatorProfile> {
    const before = await this.avatarKey(creatorId);
    await this.db.getRepository(Creator).update(creatorId, { avatarKey: null });
    await this.images.remove(before, creatorId);
    return this.get(creatorId);
  }

  private async avatarKey(creatorId: string): Promise<string | null> {
    const row = await this.db
      .getRepository(Creator)
      .createQueryBuilder('c')
      .addSelect('c.avatarKey')
      .where('c.id = :creatorId', { creatorId })
      .getOneOrFail();
    return row.avatarKey;
  }

  /** Free for this creator: no other creator has it now (deleted ones included) or had it before. */
  private async isFree(em: EntityManager, creatorId: string, slug: string): Promise<boolean> {
    const current = await em
      .getRepository(Creator)
      .exists({ where: { slug, id: Not(creatorId) }, withDeleted: true });
    if (current) return false;
    const history = await em
      .getRepository(CreatorSlugHistory)
      .exists({ where: { oldSlug: slug, creatorId: Not(creatorId) } });
    return !history;
  }

  private async sendWelcome(creatorId: string) {
    const [row] = await this.db
      .getRepository(User)
      .createQueryBuilder('u')
      .innerJoin(Creator, 'c', 'c.user_id = u.id')
      .select('u.email', 'email')
      .where('c.id = :creatorId', { creatorId })
      .getRawMany<{ email: string }>();
    if (!row) return;
    await this.emails
      .send({
        template: 'C-E04',
        to: row.email,
        idempotencyKey: `creator:${creatorId}:C-E04`,
        data: { homeUrl: this.emails.webUrl('/studio') },
      })
      .catch((err: Error) =>
        this.logger.error(`C-E04 for creator ${creatorId} failed: ${err.message}`),
      );
  }
}

const avatarPrefix = (creatorId: string) => `pa/avatars/${creatorId}`;

function slugTaken() {
  return new ConflictException({ error: 'slug_taken', message: 'That URL is taken. Try another.' });
}
