import { apiClient } from '@guestrole/api-client';
import type {
  CastUpdate,
  CreateCastUpdateInput,
  SignedUpload,
  UpdateAudienceOptions,
  UpdateMediaLink,
  UpdateMediaView,
} from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PROJECTS_QUERY_KEY } from './keys';

const updatesKey = (projectId: string) => [...PROJECTS_QUERY_KEY, projectId, 'updates'] as const;

/** C12 history: sent updates, newest first. Refetches while any is still sending. */
export function useProjectUpdates(projectId: string | undefined) {
  return useQuery({
    queryKey: updatesKey(projectId ?? ''),
    queryFn: () => apiClient.get<CastUpdate[]>(`/projects/${projectId}/updates`),
    enabled: Boolean(projectId),
    refetchInterval: (query) =>
      query.state.data?.some((u) => u.status === 'sending') ? 10_000 : false,
  });
}

/** C12 audience picker: roles and spot numbers of the paid cast. */
export function useUpdateAudience(projectId: string | undefined) {
  return useQuery({
    queryKey: [...updatesKey(projectId ?? ''), 'audience'],
    queryFn: () => apiClient.get<UpdateAudienceOptions>(`/projects/${projectId}/updates/audience`),
    enabled: Boolean(projectId),
  });
}

/**
 * Send an update. Generate `idempotencyKey` once per Send click (crypto.randomUUID()) and reuse it on retry.
 * With a file: create, upload it to the signed URL, confirm; sending starts on confirm.
 */
export function useSendUpdate(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      file,
      ...input
    }: Omit<CreateCastUpdateInput, 'media'> & { file?: File | null }) => {
      const created = await apiClient.post<{ update: CastUpdate; upload: SignedUpload | null }>(
        `/projects/${projectId}/updates`,
        { ...input, media: file ? { mime: file.type, sizeBytes: file.size } : null },
      );
      if (!file || !created.upload) return created.update;
      // The signed URL is the storage provider's, not the API's, so it goes outside apiClient.
      const put = await fetch(created.upload.url, {
        method: 'PUT',
        headers: created.upload.headers,
        body: file,
      });
      if (!put.ok) throw new Error('upload_failed');
      return apiClient.post<CastUpdate>(
        `/projects/${projectId}/updates/${created.update.id}/media/confirm`,
        { mysteryConfirmed: input.mysteryConfirmed },
      );
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: updatesKey(projectId) }),
  });
}

/** The creator previews an update's media: fetch a fresh 5-minute link at click time. */
export function useUpdateMediaLink(projectId: string) {
  return useMutation({
    mutationFn: (updateId: string) =>
      apiClient.get<UpdateMediaLink>(`/projects/${projectId}/updates/${updateId}/media`),
  });
}

/** `/u/{token}`: the media viewer linked from P05 and P06. */
export function useUpdateMediaView(token: string | undefined) {
  return useQuery({
    queryKey: ['update-media', token],
    queryFn: () => apiClient.get<UpdateMediaView>(`/u/${encodeURIComponent(token!)}`),
    enabled: Boolean(token),
    // 401/403/410 won't change on retry.
    retry: false,
    // The media link lasts 5 minutes.
    staleTime: 4 * 60_000,
  });
}
