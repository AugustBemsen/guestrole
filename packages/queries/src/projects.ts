import { apiClient } from '@guestrole/api-client';
import type {
  CancelProjectInput,
  CancelProjectPreview,
  FinishCastingPreview,
  ProjectDetail,
  ProjectFieldsInput,
  ProjectListItem,
  PublishCheck,
  ReleaseEstimateChange,
  ReleaseEstimateChangeInput,
  ReleaseProjectInput,
  ReleaseProjectPreview,
  ReleaseProjectResult,
} from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  HOME_QUERY_KEY,
  PROJECTS_LIST_QUERY_KEY,
  PROJECTS_QUERY_KEY,
  ROLES_QUERY_KEY,
} from './keys';
import { uploadPublicImage } from './public-image';

const projectKey = (projectId: string) => [...PROJECTS_QUERY_KEY, projectId] as const;

/** C09 Projects (GR-26): every project, newest first; released and cancelled are `readOnly`. */
export function useProjects() {
  return useQuery({
    queryKey: PROJECTS_LIST_QUERY_KEY,
    queryFn: () => apiClient.get<ProjectListItem[]>('/projects'),
  });
}

/** C08 / C15: the creator's own project with its roles. */
export function useProject(projectId: string | undefined) {
  return useQuery({
    queryKey: projectKey(projectId ?? ''),
    queryFn: () => apiClient.get<ProjectDetail>(`/projects/${projectId}`),
    enabled: Boolean(projectId),
  });
}

/** The review section: every reason publish would fail. Refetch after each autosave. */
export function usePublishCheck(projectId: string | undefined) {
  return useQuery({
    queryKey: [...projectKey(projectId ?? ''), 'publish-check'],
    queryFn: () => apiClient.get<PublishCheck>(`/projects/${projectId}/publish-check`),
    enabled: Boolean(projectId),
  });
}

function useProjectSaved() {
  const queryClient = useQueryClient();
  return (project: ProjectDetail) => {
    queryClient.setQueryData(projectKey(project.id), project);
    void queryClient.invalidateQueries({ queryKey: [...projectKey(project.id), 'publish-check'] });
    void queryClient.invalidateQueries({ queryKey: ROLES_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
  };
}

/** Start a draft. 409 `other_active_project` (with `projectId`) when one is already active. */
export function useCreateProject() {
  const onSaved = useProjectSaved();
  return useMutation({
    mutationFn: (input: ProjectFieldsInput = {}) =>
      apiClient.post<ProjectDetail>('/projects', input),
    onSuccess: onSaved,
  });
}

/**
 * Autosave (on blur and every 10 seconds of change) and C15 edits. Send only what changed, or the whole form:
 * unchanged locked fields are accepted.
 */
export function useUpdateProject(projectId: string) {
  const onSaved = useProjectSaved();
  return useMutation({
    mutationFn: (input: ProjectFieldsInput) =>
      apiClient.patch<ProjectDetail>(`/projects/${projectId}`, input),
    onSuccess: onSaved,
  });
}

/** CM06 (GR-36): the history of the release estimate, newest first. */
export function useReleaseEstimateChanges(projectId: string | undefined) {
  return useQuery({
    queryKey: [...projectKey(projectId ?? ''), 'release-estimate-changes'],
    queryFn: () =>
      apiClient.get<ReleaseEstimateChange[]>(`/projects/${projectId}/release-estimate/changes`),
    enabled: Boolean(projectId),
  });
}

/**
 * CM06 (GR-36): move a live project's release estimate with a note to the cast (P07). The original estimate
 * never changes. 422 `estimate_unchanged`, `invalid_field` (past, before casting closes, empty note) or
 * `names_mystery_role`; 409 `project_not_editable` once released or cancelled.
 */
export function useChangeReleaseEstimate(projectId: string) {
  const onSaved = useProjectSaved();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ReleaseEstimateChangeInput) =>
      apiClient.post<ProjectDetail>(`/projects/${projectId}/release-estimate`, input),
    onSuccess: (project) => {
      onSaved(project);
      void queryClient.invalidateQueries({
        queryKey: [...projectKey(projectId), 'release-estimate-changes'],
      });
    },
  });
}

/** Publish (after the confirmation modal). 422 `PublishBlocked` carries `reasons`. */
export function usePublishProject(projectId: string) {
  const onSaved = useProjectSaved();
  return useMutation({
    mutationFn: () => apiClient.post<ProjectDetail>(`/projects/${projectId}/publish`),
    onSuccess: onSaved,
  });
}

/** CM03: counts for the Finish casting confirmation. Fetch when the modal opens; it is not cached for long. */
export function useFinishCastingPreview(
  projectId: string | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: [...projectKey(projectId ?? ''), 'finish-casting'],
    queryFn: () => apiClient.get<FinishCastingPreview>(`/projects/${projectId}/finish-casting`),
    enabled: Boolean(projectId) && (options?.enabled ?? true),
    staleTime: 0,
  });
}

/**
 * Finish casting now (CM03 confirm). Idempotent: a second call, or the deadline job getting there first, answers
 * the project in production. 409 `project_not_live` for a draft.
 */
export function useFinishCasting(projectId: string) {
  const onSaved = useProjectSaved();
  return useMutation({
    mutationFn: () => apiClient.post<ProjectDetail>(`/projects/${projectId}/finish-casting`),
    onSuccess: onSaved,
  });
}

/** CM05: paid orders, gifts and refund totals for the Cancel project modal. */
export function useCancelProjectPreview(
  projectId: string | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: [...projectKey(projectId ?? ''), 'cancel'],
    queryFn: () => apiClient.get<CancelProjectPreview>(`/projects/${projectId}/cancel`),
    enabled: Boolean(projectId) && (options?.enabled ?? true),
    staleTime: 0,
  });
}

/**
 * Cancel a live project (CM05 confirm, after typing the title). Every paid order is refunded. 422 `title_mismatch`,
 * 409 `project_is_draft` (delete it instead) or `InvalidTransition` once released. Idempotent.
 */
export function useCancelProject(projectId: string) {
  const onSaved = useProjectSaved();
  return useMutation({
    mutationFn: (input: CancelProjectInput) =>
      apiClient.post<ProjectDetail>(`/projects/${projectId}/cancel`, input),
    onSuccess: onSaved,
  });
}

/** CM04: cast and gift counts for the Release modal (GR-25). */
export function useReleaseProjectPreview(
  projectId: string | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: [...projectKey(projectId ?? ''), 'release'],
    queryFn: () => apiClient.get<ReleaseProjectPreview>(`/projects/${projectId}/release`),
    enabled: Boolean(projectId) && (options?.enabled ?? true),
    staleTime: 0,
  });
}

/**
 * Release an in-production project (CM04 confirm): P09 to the cast, P10 to gift buyers, C-E10. Idempotent; a
 * second submit answers `changed: false`. Warn before submit when the URL host isn't in `knownHosts`.
 */
export function useReleaseProject(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ReleaseProjectInput) =>
      apiClient.post<ReleaseProjectResult>(`/projects/${projectId}/release`, input),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: projectKey(projectId) }),
        queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY }),
      ]),
  });
}

/** CM07: delete a draft (409 once published); its artwork files go with it. */
export function useDeleteDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => apiClient.delete<void>(`/projects/${projectId}`),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY }),
      ]),
  });
}

/** Project artwork (JPEG, PNG or WebP, 10 MB max). Allowed in draft and while casting is open. */
export function useProjectArtworkUpload(projectId: string) {
  const onSaved = useProjectSaved();
  return useMutation({
    mutationFn: (file: File) =>
      uploadPublicImage<ProjectDetail>(
        `/projects/${projectId}/artwork/upload-url`,
        `/projects/${projectId}/artwork`,
        file,
      ),
    onSuccess: onSaved,
  });
}
