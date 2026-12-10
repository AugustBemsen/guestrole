import { apiClient } from '@guestrole/api-client';
import type {
  ConsentInput,
  CreateParticipantInput,
  ParticipantDraft,
  SignedUpload,
} from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PARTICIPANT_DRAFT_QUERY_KEY } from './keys';

/** The fan's draft (F04). 401 means no draft or it expired: start again from the role page. */
export function useParticipantDraft(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: PARTICIPANT_DRAFT_QUERY_KEY,
    queryFn: () => apiClient.get<ParticipantDraft>('/participants/me'),
    retry: false,
    enabled: options?.enabled,
  });
}

/** Starts a draft; the API sets the httpOnly draft cookie (2 h). */
export function useCreateParticipantDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateParticipantInput) =>
      apiClient.post<{ token: string; draft: ParticipantDraft }>('/participants', input),
    onSuccess: ({ draft }) => queryClient.setQueryData(PARTICIPANT_DRAFT_QUERY_KEY, draft),
  });
}

export function useRecordConsent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ConsentInput) =>
      apiClient.post<ParticipantDraft>('/participants/me/consent', input),
    onSuccess: (draft) => queryClient.setQueryData(PARTICIPANT_DRAFT_QUERY_KEY, draft),
  });
}

/**
 * One slot upload: ask for a presigned URL, PUT the file straight to the
 * private bucket, then confirm (the API checks the bytes). `onProgress` is
 * not available with fetch; slots show an indeterminate state.
 */
export function useUploadMaterial() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ slot, file }: { slot: string; file: File }) => {
      const { materialId, upload } = await apiClient.post<{
        materialId: string;
        upload: SignedUpload;
      }>('/materials/uploads', { slot, mime: file.type, sizeBytes: file.size });
      // The signed URL is the storage provider's, not the API's, so it goes outside apiClient.
      const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: file });
      if (!put.ok) throw new Error('upload_failed');
      await apiClient.post(`/materials/${materialId}/confirm`);
      return materialId;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PARTICIPANT_DRAFT_QUERY_KEY }),
  });
}
