import { apiClient } from '@guestrole/api-client';
import type { CreatorHome } from '@guestrole/types';
import { useQuery } from '@tanstack/react-query';
import { HOME_QUERY_KEY } from './keys';

/** C07 Home: the active project, its next actions and stats, and the CM01 share link. */
export function useCreatorHome(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: HOME_QUERY_KEY,
    queryFn: () => apiClient.get<CreatorHome>('/creators/me/home'),
    enabled: options?.enabled,
    // Sales come in while the creator watches; keep it fresh without hammering the API.
    refetchInterval: 30_000,
  });
}
