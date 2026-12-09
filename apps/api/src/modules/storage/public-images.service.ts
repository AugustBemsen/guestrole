import { Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { PUBLIC_IMAGE_MIMES, UPLOAD_URL_TTL_SECONDS } from '@guestrole/shared';
import { randomUUID } from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';
import { type SignedUpload, StorageService } from './storage.service';

export interface PublicImageUpload {
  key: string;
  upload: SignedUpload;
}

/**
 * Public images: creator avatars, project and role artwork (GR-7, GR-9). Each
 * owner gets its own key prefix (`pa/avatars/{creatorId}`, `pa/projects/{id}`,
 * `pa/roles/{id}`), so confirming a key checks that it belongs to the owner
 * being changed. The bytes are sniffed before the key is used anywhere.
 */
@Injectable()
export class PublicImagesService {
  private readonly logger = new Logger(PublicImagesService.name);

  constructor(private readonly storage: StorageService) {}

  /** Callers validate mime and size in their DTO; this signs both into the URL. */
  async signUpload(prefix: string, mime: string, sizeBytes: number): Promise<PublicImageUpload> {
    const key = `${prefix}/${randomUUID()}`;
    const upload = await this.storage.signUpload(
      'public',
      key,
      mime,
      sizeBytes,
      UPLOAD_URL_TTL_SECONDS,
    );
    return { key, upload };
  }

  /**
   * Throws 422 `not_your_upload` (key outside the prefix), `not_uploaded`, or
   * `file_type_mismatch` (not a JPEG, PNG or WebP, or too big; the file is
   * deleted). Resolves when the key is safe to store.
   */
  async verify(prefix: string, key: string, maxBytes: number): Promise<void> {
    if (!key.startsWith(`${prefix}/`) || key.slice(prefix.length + 1).includes('/')) {
      throw new UnprocessableEntityException({ error: 'not_your_upload' });
    }
    const head = await this.storage.head('public', key);
    if (!head) throw new UnprocessableEntityException({ error: 'not_uploaded' });
    const sniffed = await fileTypeFromBuffer(await this.storage.read('public', key, 4100));
    if (
      !sniffed ||
      !(PUBLIC_IMAGE_MIMES as readonly string[]).includes(sniffed.mime) ||
      head.sizeBytes > maxBytes
    ) {
      await this.storage.delete('public', key);
      throw new UnprocessableEntityException({ error: 'file_type_mismatch' });
    }
  }

  url(key: string | null): string | null {
    return key ? this.storage.publicUrl(key) : null;
  }

  /** Best effort: a leftover public image is harmless, a failed request is not. */
  async remove(key: string | null | undefined, ownerId: string): Promise<void> {
    if (!key) return;
    await this.storage.delete('public', key).catch((err: Error) => {
      this.logger.warn(`Old image of ${ownerId} not deleted: ${err.message}`);
    });
  }
}
