import { apiClient } from '@guestrole/api-client';
import type { LegalInfo } from '@guestrole/types';
import { useQuery } from '@tanstack/react-query';
import { LEGAL_QUERY_KEY } from './keys';

/** Footer links, W05 to W08 versions, the draft banner flag and the support email (GR-33). */
export function useLegalInfo() {
  return useQuery({
    queryKey: LEGAL_QUERY_KEY,
    queryFn: () => apiClient.get<LegalInfo>('/legal'),
    staleTime: 5 * 60_000,
  });
}
