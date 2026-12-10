import { apiClient } from '@guestrole/api-client';
import type {
  MaterialDownload,
  MaterialExport,
  ProjectMaterials,
  ReplacementRequestView,
} from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HOME_QUERY_KEY, PROJECTS_QUERY_KEY } from './keys';

const materialsKey = (projectId: string) =>
  [...PROJECTS_QUERY_KEY, projectId, 'materials'] as const;

/**
 * C14 Cast materials. Thumbnails are 5-minute links, so the list refetches every 4 minutes while open.
 */
export function useProjectMaterials(projectId: string | undefined) {
  return useQuery({
    queryKey: materialsKey(projectId ?? ''),
    queryFn: () => apiClient.get<ProjectMaterials>(`/projects/${projectId}/materials`),
    enabled: Boolean(projectId),
    refetchInterval: 4 * 60_000,
  });
}

/** One file: fetch a fresh link at click time and open it (it downloads as an attachment). */
export function useDownloadMaterial(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (materialId: string) =>
      apiClient.get<MaterialDownload>(`/projects/${projectId}/materials/${materialId}/download`),
    // The file is no longer New.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: materialsKey(projectId) }),
  });
}

/** Call when a cast member's card is opened: clears their New badges. */
export function useMarkCastMemberSeen(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (participantId: string) =>
      apiClient.post<{ cleared: number }>(
        `/projects/${projectId}/materials/cast/${participantId}/seen`,
      ),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: materialsKey(projectId) }),
        queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY }),
      ]),
  });
}

/** Start a ZIP of the whole project, or of one role (`roleId`). 409 `nothing_to_export` without files. */
export function useStartMaterialsExport(projectId: string) {
  return useMutation({
    mutationFn: (roleId?: string) =>
      apiClient.post<MaterialExport>(
        `/projects/${projectId}/materials/exports`,
        roleId ? { roleId } : {},
      ),
  });
}

/** Polls an export every 2 seconds until it is ready, failed or expired. */
export function useMaterialsExport(projectId: string, exportId: string | undefined) {
  return useQuery({
    queryKey: [...materialsKey(projectId), 'exports', exportId ?? ''],
    queryFn: () =>
      apiClient.get<MaterialExport>(`/projects/${projectId}/materials/exports/${exportId}`),
    enabled: Boolean(exportId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'pending' || status === 'building' ? 2000 : false;
    },
  });
}

/**
 * CM02: ask a cast member to replace or add specific files. The card shows the open request after
 * the list refetches. 409 `replacement_already_open` when one is already open.
 */
export function useRequestReplacement(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      participantId,
      slots,
      reason,
    }: {
      participantId: string;
      slots: string[];
      reason: string;
    }) =>
      apiClient.post<ReplacementRequestView>(
        `/projects/${projectId}/materials/cast/${participantId}/replacements`,
        { slots, reason },
      ),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: materialsKey(projectId) }),
        queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY }),
      ]),
  });
}
