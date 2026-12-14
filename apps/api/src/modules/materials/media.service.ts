import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  DOWNLOAD_URL_TTL_SECONDS,
  MaterialAccessState,
  MEDIA_PREVIEW_MAX_PX,
  MEDIA_RULES,
  type MediaKind,
  PaymentStatus,
  UPLOAD_URL_TTL_SECONDS,
  VOICE_DEFAULT_MAX_SECONDS,
  VOICE_MIN_SECONDS,
} from '@guestrole/shared';
import { fileTypeFromBuffer } from 'file-type';
import { parseBuffer } from 'music-metadata';
import sharp from 'sharp';
import { DataSource, In, IsNull, Not } from 'typeorm';
import { Order } from '../orders/entities/order.entity';
import { slotsForRole } from '../participants/completeness';
import { Participant } from '../orders/entities/participant.entity';
import { type SignedUpload, StorageService } from '../storage/storage.service';
import { Material } from './entities/material.entity';
import {
  canDownload,
  FOREIGN_MATERIAL_REASONS,
  type MaterialAccessFacts,
  type MediaActor,
} from './media-access';

/** Bytes needed by file-type to sniff every allowed format. */
const SNIFF_BYTES = 4100;

/** Containers browsers record voice in, detected as video, stored as the audio type when they hold only audio. */
const AUDIO_CONTAINERS: Record<string, string> = {
  'video/webm': 'audio/webm',
  'video/mp4': 'audio/mp4',
};

export function mediaKindOf(mime: string): MediaKind | null {
  for (const kind of Object.keys(MEDIA_RULES) as MediaKind[]) {
    if ((MEDIA_RULES[kind].mimes as readonly string[]).includes(mime)) return kind;
  }
  return null;
}

export interface UploadRequest {
  participantId: string;
  slot: string;
  mime: string;
  sizeBytes: number;
}

/**
 * Personal media (GR-12): uploads go straight to the private bucket with a
 * presigned PUT, are verified by magic bytes in confirmUpload, and are read
 * back only through short-lived signed GETs after an access check. Object
 * keys and signed URLs are never logged.
 */
@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storage: StorageService,
  ) {}

  async createUploadUrl(req: UploadRequest): Promise<{ materialId: string; upload: SignedUpload }> {
    const kind = mediaKindOf(req.mime);
    if (!kind)
      throw new UnprocessableEntityException({ error: 'unsupported_type', mime: req.mime });
    const { maxBytes } = MEDIA_RULES[kind];
    if (req.sizeBytes < 1 || req.sizeBytes > maxBytes) {
      throw new UnprocessableEntityException({ error: 'file_too_large', maxBytes });
    }
    const participant = await this.dataSource
      .getRepository(Participant)
      .findOneBy({ id: req.participantId });
    if (!participant) throw new NotFoundException('Participant not found');

    const objectKey = this.storage.newKey('private');
    const material = await this.dataSource.getRepository(Material).save({
      participantId: participant.id,
      slot: req.slot,
      objectKey,
      mime: req.mime,
      sizeBytes: req.sizeBytes,
      accessState: (await this.isPaid(participant))
        ? MaterialAccessState.Available
        : MaterialAccessState.PendingPayment,
    });
    const upload = await this.storage.signUpload(
      'private',
      objectKey,
      req.mime,
      req.sizeBytes,
      UPLOAD_URL_TTL_SECONDS,
    );
    return { materialId: material.id, upload };
  }

  /**
   * Checks the uploaded bytes. A file whose magic bytes are not an allowed
   * type of the declared kind is deleted and rejected (422). A valid photo
   * gets a private preview. The new file supersedes earlier ones in its slot.
   */
  async confirmUpload(materialId: string, participantId: string): Promise<Material> {
    return (await this.confirm(materialId, participantId)).material;
  }

  /**
   * confirmUpload, also saying whether this call is the one that verified the file. Concurrent
   * confirms of a participant's files are serialised on the participant row (GR-54): versions only
   * go up and exactly one file per slot stays live, however many requests race.
   */
  async confirm(
    materialId: string,
    participantId: string,
  ): Promise<{ material: Material; verifiedNow: boolean }> {
    const repo = this.dataSource.getRepository(Material);
    const material = await repo.findOne({
      where: { id: materialId, participantId },
      select: {
        id: true,
        participantId: true,
        slot: true,
        objectKey: true,
        mime: true,
        sizeBytes: true,
        verifiedAt: true,
        accessState: true,
      },
    });
    if (!material) throw new NotFoundException('Material not found');
    if (material.verifiedAt)
      return { material: await this.publicView(material.id), verifiedNow: false };

    const head = await this.storage.head('private', material.objectKey);
    if (!head) throw new UnprocessableEntityException({ error: 'not_uploaded' });

    const kind = mediaKindOf(material.mime)!;
    const reject = async (body: Record<string, unknown>) => {
      await this.storage.delete('private', material.objectKey);
      await repo.update(material.id, { accessState: MaterialAccessState.Deleted });
      await repo.softDelete(material.id);
      return new UnprocessableEntityException(body);
    };
    if (head.sizeBytes > MEDIA_RULES[kind].maxBytes) {
      throw await reject({ error: 'file_type_mismatch' });
    }
    const sniffed = await fileTypeFromBuffer(
      await this.storage.read('private', material.objectKey, SNIFF_BYTES),
    );
    // file-type may add parameters (`audio/ogg; codecs=opus`).
    let detected = sniffed?.mime.split(';')[0].trim();
    let durationMs: number | null = null;
    if (kind === 'voice') {
      const voice = await this.checkVoice(material, detected);
      if ('error' in voice) throw await reject(voice);
      detected = voice.mime;
      durationMs = voice.durationMs;
    } else if (!detected || mediaKindOf(detected) !== kind) {
      throw await reject({ error: 'file_type_mismatch' });
    }

    const previewKey = kind === 'photo' ? await this.makePreview(material.objectKey) : null;

    const verifiedNow = await this.dataSource.transaction(async (em) => {
      await em
        .getRepository(Participant)
        .createQueryBuilder('p')
        .setLock('pessimistic_write')
        .where('p.id = :participantId', { participantId })
        .getOneOrFail();
      // Another request verified it while this one was checking the file.
      const current = await em
        .getRepository(Material)
        .findOne({ where: { id: material.id }, select: { id: true, verifiedAt: true } });
      if (!current || current.verifiedAt) return false;
      const previous = await em.getRepository(Material).find({
        where: {
          participantId,
          slot: material.slot,
          id: Not(material.id),
          verifiedAt: Not(IsNull()),
          accessState: In([MaterialAccessState.PendingPayment, MaterialAccessState.Available]),
        },
        select: { id: true },
      });
      // Highest version ever verified in the slot, whatever its state now, so numbers never repeat.
      const [{ max }] = await em.query<{ max: number | null }[]>(
        `SELECT MAX(version) AS max FROM materials
          WHERE participant_id = $1 AND slot = $2 AND verified_at IS NOT NULL`,
        [participantId, material.slot],
      );
      const version = (max ?? 0) + 1;
      if (previous.length) {
        await em
          .getRepository(Material)
          .update(
            { id: In(previous.map((m) => m.id)) },
            { accessState: MaterialAccessState.Superseded },
          );
      }
      await em.getRepository(Material).update(material.id, {
        verifiedAt: new Date(),
        mime: detected,
        sizeBytes: head.sizeBytes,
        durationMs,
        previewKey,
        version,
        // Uploaded by a paid cast member (cast link): New in Studio until the creator opens it (GR-20).
        newForCreator: material.accessState === MaterialAccessState.Available,
      });
      return true;
    });
    return { material: await this.publicView(material.id), verifiedNow };
  }

  /** A 5-minute attachment download URL, after the GR-12 access check. */
  async createDownloadUrl(
    materialId: string,
    actor: MediaActor,
    variant: 'original' | 'preview' = 'original',
  ): Promise<{ url: string; expiresAt: Date }> {
    const row = await this.dataSource
      .getRepository(Material)
      .createQueryBuilder('m')
      .withDeleted()
      .innerJoin(Participant, 'p', 'p.id = m.participant_id')
      .innerJoin('roles', 'r', 'r.id = p.role_id')
      .innerJoin('projects', 'pr', 'pr.id = r.project_id')
      .leftJoin(Order, 'o', 'o.id = p.order_id')
      .select([
        'm.object_key AS object_key',
        'm.preview_key AS preview_key',
        'm.slot AS slot',
        'm.mime AS mime',
        'm.participant_id AS participant_id',
        'm.access_state AS access_state',
        'm.verified_at AS verified_at',
        'm.deleted_at AS deleted_at',
        'pr.creator_id AS creator_id',
        'o.payment_status AS payment_status',
        'p.consent_id AS consent_id',
      ])
      .where('m.id = :materialId', { materialId })
      .getRawOne<Record<string, string | null>>();
    if (!row) throw new NotFoundException('Material not found');

    const facts: MaterialAccessFacts = {
      participantId: row.participant_id!,
      projectCreatorId: row.creator_id!,
      orderPaymentStatus: row.payment_status as PaymentStatus | null,
      hasConsent: Boolean(row.consent_id),
      accessState: row.access_state as MaterialAccessState,
      verified: Boolean(row.verified_at),
      deleted: Boolean(row.deleted_at),
    };
    const decision = canDownload(actor, facts);
    if (!decision.allowed) {
      if (FOREIGN_MATERIAL_REASONS.has(decision.reason))
        throw new NotFoundException('Material not found');
      throw new ForbiddenException({ error: decision.reason });
    }

    const key = variant === 'preview' ? row.preview_key : row.object_key;
    if (!key) throw new NotFoundException('No preview for this file');
    const ext = (variant === 'preview' ? 'image/webp' : row.mime!).split('/')[1];
    const url = await this.storage.signDownload(
      'private',
      key,
      DOWNLOAD_URL_TTL_SECONDS,
      `${row.slot}${variant === 'preview' ? '-preview' : ''}.${ext}`,
    );
    return { url, expiresAt: new Date(Date.now() + DOWNLOAD_URL_TTL_SECONDS * 1000) };
  }

  /**
   * GR-38: a voice upload must be audio only (browsers record webm or mp4 containers, accepted when they hold
   * no video), readable, at least VOICE_MIN_SECONDS long and no longer than the slot allows (plus half a
   * second for encoder padding). Answers the type to store and the length, or the reason it is refused.
   */
  private async checkVoice(
    material: Pick<Material, 'participantId' | 'slot' | 'objectKey'>,
    detected: string | undefined,
  ): Promise<{ mime: string; durationMs: number } | { error: string; maxSeconds?: number }> {
    if (!detected) return { error: 'file_type_mismatch' };
    const container = AUDIO_CONTAINERS[detected];
    const audioType = mediaKindOf(detected) === 'voice' ? detected : container;
    if (!audioType) return { error: 'file_type_mismatch' };
    const maxSeconds = await this.voiceLimit(material.participantId, material.slot);
    let format: { hasAudio?: boolean; hasVideo?: boolean; duration?: number };
    try {
      ({ format } = await parseBuffer(
        await this.storage.read('private', material.objectKey),
        { mimeType: detected },
        { duration: true, skipCovers: true },
      ));
    } catch (err) {
      this.logger.warn(`Voice file unreadable: ${(err as Error).message}`);
      return { error: 'voice_unreadable' };
    }
    if (format.hasVideo || format.hasAudio === false) return { error: 'voice_has_video' };
    const seconds = format.duration;
    if (seconds === undefined || !Number.isFinite(seconds)) return { error: 'voice_unreadable' };
    if (seconds < VOICE_MIN_SECONDS) return { error: 'voice_too_short' };
    if (seconds > maxSeconds + 0.5) return { error: 'voice_too_long', maxSeconds };
    return { mime: audioType, durationMs: Math.round(seconds * 1000) };
  }

  /** The slot's limit from the role (default when the slot is gone or not voice). */
  private async voiceLimit(participantId: string, slot: string): Promise<number> {
    const [row]: { extras: unknown[] }[] = await this.dataSource.query(
      `SELECT r."extras" FROM "participants" p JOIN "roles" r ON r."id" = p."role_id" WHERE p."id" = $1`,
      [participantId],
    );
    const found = row ? slotsForRole(row).find((s) => s.slot === slot) : undefined;
    return found?.kind === 'voice' && found.maxSeconds
      ? found.maxSeconds
      : VOICE_DEFAULT_MAX_SECONDS;
  }

  private async makePreview(objectKey: string): Promise<string | null> {
    try {
      const original = await this.storage.read('private', objectKey);
      const preview = await sharp(original)
        .rotate()
        .resize(MEDIA_PREVIEW_MAX_PX, MEDIA_PREVIEW_MAX_PX, {
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 80 })
        .toBuffer();
      const previewKey = `${objectKey}-preview`;
      await this.storage.put('private', previewKey, preview, 'image/webp');
      return previewKey;
    } catch (err) {
      // HEIC is not decodable by the prebuilt sharp; the original stays downloadable.
      this.logger.warn(`No preview generated: ${(err as Error).message}`);
      return null;
    }
  }

  private async isPaid(participant: Participant): Promise<boolean> {
    if (!participant.orderId) return false;
    const order = await this.dataSource.getRepository(Order).findOneBy({ id: participant.orderId });
    return order?.paymentStatus === PaymentStatus.Paid;
  }

  /** The material without private columns. */
  private publicView(id: string): Promise<Material> {
    return this.dataSource.getRepository(Material).findOneByOrFail({ id });
  }
}
