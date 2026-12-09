import { apiClient } from '@guestrole/api-client';
import type { ImageUploadTicket } from '@guestrole/types';

/**
 * Public image upload (avatar, project or role artwork): ask ``uploadUrlPath`` for a signed URL, PUT the file to
 * storage, then confirm at `confirmPath`, which checks the bytes and answers the updated resource.
 */
export async function uploadPublicImage<T>(
  uploadUrlPath: string,
  confirmPath: string,
  file: File,
): Promise<T> {
  const { key, upload } = await apiClient.post<ImageUploadTicket>(uploadUrlPath, {
    mime: file.type,
    sizeBytes: file.size,
  });
  // The signed URL is the storage provider's, not the API's, so it goes outside apiClient.
  const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: file });
  if (!put.ok) throw new Error('upload_failed');
  return apiClient.post<T>(confirmPath, { key });
}
