import { apiClient } from '@guestrole/api-client';
import type { CreateRoleInput, RoleInput, RoleSummary } from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HOME_QUERY_KEY, PROJECTS_QUERY_KEY, ROLES_QUERY_KEY } from './keys';
import { uploadPublicImage } from './public-image';

const rolesKey = (projectId: string) => [...ROLES_QUERY_KEY, 'project', projectId] as const;

/** C13: the project's roles with sold, reserved and available counts. */
export function useProjectRoles(projectId: string | undefined) {
  return useQuery({
    queryKey: rolesKey(projectId ?? ''),
    queryFn: () => apiClient.get<RoleSummary[]>(`/projects/${projectId}/roles`),
    enabled: Boolean(projectId),
  });
}

function useInvalidateRoles() {
  const queryClient = useQueryClient();
  // The project editor embeds roles and its publish check depends on them.
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ROLES_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY }),
    ]);
}

/** Add a role (draft or casting open). */
export function useCreateRole(projectId: string) {
  const invalidate = useInvalidateRoles();
  return useMutation({
    mutationFn: (input: CreateRoleInput) =>
      apiClient.post<RoleSummary>(`/projects/${projectId}/roles`, input),
    onSuccess: invalidate,
  });
}

/** Edit an unsold, unreserved role (409 `role_locked` / `role_reserved` otherwise). */
export function useUpdateRole() {
  const invalidate = useInvalidateRoles();
  return useMutation({
    mutationFn: ({ roleId, ...input }: RoleInput & { roleId: string }) =>
      apiClient.patch<RoleSummary>(`/roles/${roleId}`, input),
    onSuccess: invalidate,
  });
}

/** Add 1 to 100 spots to any role while casting is open, locked or sold out included (500 per role at most). */
export function useAddRoleSpots() {
  const invalidate = useInvalidateRoles();
  return useMutation({
    mutationFn: ({ roleId, count }: { roleId: string; count: number }) =>
      apiClient.post<RoleSummary>(`/roles/${roleId}/spots`, { count }),
    onSuccess: invalidate,
  });
}

/** CM08: delete an unsold role (soft delete). */
export function useDeleteRole() {
  const invalidate = useInvalidateRoles();
  return useMutation({
    mutationFn: (roleId: string) => apiClient.delete<void>(`/roles/${roleId}`),
    onSuccess: invalidate,
  });
}

/** Role artwork (JPEG, PNG or WebP, 10 MB max); same lock rules as editing the role. */
export function useRoleArtworkUpload() {
  const invalidate = useInvalidateRoles();
  return useMutation({
    mutationFn: ({ roleId, file }: { roleId: string; file: File }) =>
      uploadPublicImage<RoleSummary>(
        `/roles/${roleId}/artwork/upload-url`,
        `/roles/${roleId}/artwork`,
        file,
      ),
    onSuccess: invalidate,
  });
}
