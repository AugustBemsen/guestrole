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
} from '@guestrole/shared';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { DataSource } from 'typeorm';
import { Order } from '../orders/entities/order.entity';
import { Participant } from '../orders/entities/participant.entity';
import { type SignedUpload, StorageService } from '../storage/storage.service';
import { Material } from './entities/material.entity';
import { MalwareScanJob } from './malware/malware-scan.job';
import { lockParticipant, nextVersion, promoteMaterial } from './material-versions';
import { canDownload, type MaterialAccessFacts, type MediaActor } from './media-access';

/** Bytes needed by file-type to sniff every allowed format. */
const SNIFF_BYTES = 4100;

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
    private readonly scans: MalwareScanJob,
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
   * gets a private preview. With malware scanning off, the new file supersedes
   * earlier ones in its slot at once; with it on (GR-39) the file waits in
   * `pending_scan`, hidden from everyone, and the scan job promotes it when clean.
   * `notifyCreator` asks for C-E07 once the file is clean (the caller records it
   * itself when scanning is off).
   */
  async confirmUpload(
    materialId: string,
    participantId: string,
    opts: { notifyCreator?: boolean } = {},
  ): Promise<Material> {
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
    if (material.verifiedAt) return this.publicView(material.id);

    const head = await this.storage.head('private', material.objectKey);
    if (!head) throw new UnprocessableEntityException({ error: 'not_uploaded' });

    const kind = mediaKindOf(material.mime)!;
    const sniffed = await fileTypeFromBuffer(
      await this.storage.read('private', material.objectKey, SNIFF_BYTES),
    );
    const detected = sniffed?.mime;
    if (
      !detected ||
      mediaKindOf(detected) !== kind ||
      head.sizeBytes > MEDIA_RULES[kind].maxBytes
    ) {
      await this.storage.delete('private', material.objectKey);
      await repo.update(material.id, { accessState: MaterialAccessState.Deleted });
      await repo.softDelete(material.id);
      throw new UnprocessableEntityException({ error: 'file_type_mismatch' });
    }

    const previewKey = kind === 'photo' ? await this.makePreview(material.objectKey) : null;
    const scanning = this.scans.enabled;

    await this.dataSource.transaction(async (em) => {
      await lockParticipant(em, participantId);
      const current = await em.getRepository(Material).findOne({
        where: { id: material.id },
        select: { id: true, verifiedAt: true, accessState: true },
      });
      // A concurrent confirm of the same file got here first.
      if (!current || current.verifiedAt) return;
      const version = await nextVersion(em, participantId, material.slot);
      await em.getRepository(Material).update(material.id, {
        verifiedAt: new Date(),
        mime: detected,
        sizeBytes: head.sizeBytes,
        previewKey,
        version,
        // Uploaded by a paid cast member (cast link): New in Studio until the creator opens it (GR-20).
        newForCreator: current.accessState === MaterialAccessState.Available,
        ...(scanning
          ? {
              accessState: MaterialAccessState.PendingScan,
              scanNextAt: new Date(),
              scanAttempts: 0,
              notifyOnClean: opts.notifyCreator === true,
            }
          : {}),
      });
      if (!scanning) {
        await promoteMaterial(em, { id: material.id, participantId, slot: material.slot, version });
      }
    });
    if (scanning) this.scans.kick();
    return this.publicView(material.id);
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
    if (!decision.allowed) throw new ForbiddenException({ error: decision.reason });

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
