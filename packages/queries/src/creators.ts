import { apiClient, crudQueryString, type CrudQuery } from '@guestrole/api-client';
import type { CreateCreatorInput, Creator, Paginated, UpdateCreatorInput } from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CREATOR_QUERY_KEY, CREATORS_LIST_QUERY_KEY, CREATORS_QUERY_KEY } from './keys';

/**
 * Ask for only the columns a screen renders with `fields`; the result type
 * narrows to them (plus `id`, which the API always returns).
 */
export function useCreators<K extends keyof Creator = keyof Creator>(
  query: CrudQuery<Creator> & { fields?: K[] } = {},
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: [...CREATORS_LIST_QUERY_KEY, query],
    queryFn: () =>
      apiClient.get<Paginated<Pick<Creator, K | 'id'>>>(`/creators${crudQueryString(query)}`),
    enabled: options?.enabled,
  });
}

export function useCreator(id: string | undefined, query: CrudQuery<Creator> = {}) {
  return useQuery({
    queryKey: [...CREATOR_QUERY_KEY, id, query],
    queryFn: () => apiClient.get<Creator>(`/creators/${id}${crudQueryString(query)}`),
    enabled: Boolean(id),
  });
}

export function useCreateCreator() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCreatorInput) => apiClient.post<Creator>('/creators', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: CREATORS_QUERY_KEY }),
  });
}

export function useUpdateCreator() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: UpdateCreatorInput & { id: string }) =>
      apiClient.patch<Creator>(`/creators/${id}`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: CREATORS_QUERY_KEY }),
  });
}

export function useDeleteCreator() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete<void>(`/creators/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: CREATORS_QUERY_KEY }),
  });
}
