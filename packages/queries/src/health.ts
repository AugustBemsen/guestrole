import { apiClient } from '@guestrole/api-client';
import type { HealthStatus } from '@guestrole/types';
import { useQuery } from '@tanstack/react-query';
import { HEALTH_QUERY_KEY } from './keys';

export function useHealth(options?: { refetchInterval?: number }) {
  return useQuery({
    queryKey: HEALTH_QUERY_KEY,
    queryFn: () => apiClient.get<HealthStatus>('/health'),
    refetchInterval: options?.refetchInterval,
    retry: false,
  });
}
