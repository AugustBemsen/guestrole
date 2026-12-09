import { apiClient } from '@guestrole/api-client';
import type { OrderStatusView } from '@guestrole/types';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ORDER_STATUS_QUERY_KEY } from './keys';

const POLL_MS = 2_000;
const POLL_FOR_MS = 60_000;

/**
 * F06: polls every 2 seconds while the payment is pending, for up to 60
 * seconds after mount, then stops (the page shows the F02 "confirming" copy).
 */
export function useOrderStatus(orderId: string | undefined, token: string | undefined) {
  const [startedAt] = useState(() => Date.now());
  return useQuery({
    queryKey: [...ORDER_STATUS_QUERY_KEY, orderId],
    queryFn: () =>
      apiClient.get<OrderStatusView>(`/orders/${orderId}/status`, {
        headers: { 'X-Order-Token': token },
      }),
    enabled: Boolean(orderId && token),
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.status === 'pending' && Date.now() - startedAt < POLL_FOR_MS
        ? POLL_MS
        : false,
  });
}
