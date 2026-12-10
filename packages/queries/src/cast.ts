import { apiClient } from '@guestrole/api-client';
import type { CastDetails, CastMaterials, SignedUpload } from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CAST_QUERY_KEY } from './keys';

const enc = encodeURIComponent;

/** `/cast/{token}`: casting details for the fan who holds the email link (GR-53). */
export function useCastDetails(token: string | undefined) {
  return useQuery({
    queryKey: [...CAST_QUERY_KEY, token, 'details'],
    queryFn: () => apiClient.get<CastDetails>(`/cast/${enc(token!)}`),
    enabled: Boolean(token),
    // 401/410 mean "Send me a new link"; retrying won't help.
    retry: false,
  });
}

/** Slots with thumbnails (5-minute signed URLs, so refetch on focus is fine). */
export function useCastMaterials(token: string | undefined) {
  return useQuery({
    queryKey: [...CAST_QUERY_KEY, token, 'materials'],
    queryFn: () => apiClient.get<CastMaterials>(`/cast/${enc(token!)}/materials`),
    enabled: Boolean(token),
    retry: false,
  });
}

/** Add or replace a photo from the casting page: signed upload, then server-side check. */
export function useCastUpload(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ slot, file }: { slot: string; file: File }) => {
      const { materialId, upload } = await apiClient.post<{
        materialId: string;
        upload: SignedUpload;
      }>(`/cast/${enc(token)}/materials/upload-url`, {
        slot,
        mime: file.type,
        sizeBytes: file.size,
      });
      // The signed URL is the storage provider's, not the API's, so it goes outside apiClient.
      const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: file });
      if (!put.ok) throw new Error('upload_failed');
      await apiClient.post(`/cast/${enc(token)}/materials/confirm`, { materialId });
      return materialId;
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: [...CAST_QUERY_KEY, token, 'materials'] }),
  });
}

/** "Send me a new link": always answers `{ sent: true }`, known email or not. */
export function useResendCastLink() {
  return useMutation({
    mutationFn: (email: string) => apiClient.post<{ sent: true }>('/cast/resend-link', { email }),
  });
}
