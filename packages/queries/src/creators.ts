import { apiClient, crudQueryString, type CrudQuery } from '@guestrole/api-client';
import type { Creator, Paginated } from '@guestrole/types';
import { useQuery } from '@tanstack/react-query';
import { CREATOR_QUERY_KEY, CREATORS_LIST_QUERY_KEY } from './keys';

/**
 * Public, read-only creator profiles. Ask for only the columns a screen renders with `fields`; the result type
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
