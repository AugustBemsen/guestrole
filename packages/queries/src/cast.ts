import { apiClient } from '@guestrole/api-client';
import type {
  CastDetails,
  ConsentInput,
  ParticipantDraft,
  CastMaterials,
  ReplacementRequestView,
  SignedUpload,
  UpdateMediaLink,
} from '@guestrole/types';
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

/**
 * Add or replace a photo from the casting page: signed upload, then server-side check.
 * Pass `requestId` in the replacement variant (`?request={id}`): only the requested slots are allowed.
 */
export function useCastUpload(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      slot,
      file,
      requestId,
    }: {
      slot: string;
      file: File;
      requestId?: string;
    }) => {
      const { materialId, upload } = await apiClient.post<{
        materialId: string;
        upload: SignedUpload;
      }>(`/cast/${enc(token)}/materials/upload-url`, {
        slot,
        mime: file.type,
        sizeBytes: file.size,
        ...(requestId ? { requestId } : {}),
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

/** F04 replacement variant: the request's reason and slots, whatever its status. */
export function useCastReplacement(token: string | undefined, requestId: string | undefined) {
  return useQuery({
    queryKey: [...CAST_QUERY_KEY, token, 'replacements', requestId],
    queryFn: () =>
      apiClient.get<ReplacementRequestView>(`/cast/${enc(token!)}/replacements/${enc(requestId!)}`),
    enabled: Boolean(token && requestId),
    retry: false,
  });
}

/** Submit the replacement once every requested slot has a new file. 422 `replacement_incomplete` lists `missing`. */
export function useSubmitCastReplacement(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (requestId: string) =>
      apiClient.post<ReplacementRequestView>(
        `/cast/${enc(token)}/replacements/${enc(requestId)}/submit`,
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...CAST_QUERY_KEY, token] }),
  });
}

/** A cast update's media on the casting page: fetch a fresh 5-minute link at click time. */
export function useCastUpdateMedia(token: string) {
  return useMutation({
    mutationFn: (updateId: string) =>
      apiClient.get<UpdateMediaLink>(`/cast/${enc(token)}/updates/${enc(updateId)}/media`),
  });
}

/** "Send me a new link": always answers `{ sent: true }`, known email or not. */
export function useResendCastLink() {
  return useMutation({
    mutationFn: (email: string) => apiClient.post<{ sent: true }>('/cast/resend-link', { email }),
  });
}

/** F04 gift variant (GR-30): the recipient's consent. Leave `refundPolicy` out: the recipient did not pay. */
export function useCastConsent(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ConsentInput) =>
      apiClient.post<ParticipantDraft>(`/cast/${enc(token)}/consent`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...CAST_QUERY_KEY, token] }),
  });
}

/** F04 gift variant "Submit": once consent and the required photos are in. Answers the updated details. */
export function useSubmitGiftCasting(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<CastDetails>(`/cast/${enc(token)}/submit`),
    onSuccess: (details) => {
      queryClient.setQueryData([...CAST_QUERY_KEY, token, 'details'], details);
      return queryClient.invalidateQueries({ queryKey: [...CAST_QUERY_KEY, token] });
    },
  });
}
