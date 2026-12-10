import { apiClient } from '@guestrole/api-client';
import type { ApiVersion, HealthStatus } from '@guestrole/types';
import { useQuery } from '@tanstack/react-query';
import { HEALTH_QUERY_KEY, HEALTH_VERSION_QUERY_KEY } from './keys';

export function useHealth(options?: { refetchInterval?: number }) {
  return useQuery({
    queryKey: HEALTH_QUERY_KEY,
    queryFn: () => apiClient.get<HealthStatus>('/health'),
    refetchInterval: options?.refetchInterval,
    retry: false,
  });
}

/** Running build and Stripe mode, e.g. for a "test mode" banner in the admin console (GR-35). */
export function useApiVersion() {
  return useQuery({
    queryKey: HEALTH_VERSION_QUERY_KEY,
    queryFn: () => apiClient.get<ApiVersion>('/health/version'),
    staleTime: Infinity,
  });
}
