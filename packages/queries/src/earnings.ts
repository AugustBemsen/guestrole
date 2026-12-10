import { apiClient } from '@guestrole/api-client';
import type { CreatorEarnings, EarningsOrdersPage, EarningsOrdersQuery } from '@guestrole/types';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { EARNINGS_QUERY_KEY } from './keys';

/** C10 (GR-26): totals per currency, per project, and recorded payouts. No withdraw: payouts are manual. */
export function useEarnings() {
  return useQuery({
    queryKey: [...EARNINGS_QUERY_KEY, 'summary'],
    queryFn: () => apiClient.get<CreatorEarnings>('/creators/me/earnings'),
  });
}

/** C10 per-order table, newest first; page with `limit` (1–200) and `offset`. */
export function useEarningsOrders(query: EarningsOrdersQuery = {}) {
  return useQuery({
    queryKey: [...EARNINGS_QUERY_KEY, 'orders', query],
    queryFn: () =>
      apiClient.get<EarningsOrdersPage>('/creators/me/earnings/orders', { params: query }),
    placeholderData: keepPreviousData,
  });
}
