import { apiClient } from '@guestrole/api-client';
import type { StripeConnectStatus, StripeLink } from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ME_QUERY_KEY, STRIPE_CONNECT_QUERY_KEY } from './keys';

/** Stripe Connect status of the signed-in creator (C08 publish gate, C11). */
export function useStripeConnectStatus(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: STRIPE_CONNECT_QUERY_KEY,
    queryFn: () => apiClient.get<StripeConnectStatus>('/stripe/connect/status'),
    enabled: options?.enabled,
  });
}

/**
 * Onboarding link: creates the Express account on first use. Redirect with
 * `window.location.assign(link.url)`. The refresh page uses `refresh: true`.
 */
export function useStripeOnboardingLink() {
  return useMutation({
    mutationFn: ({ refresh = false }: { refresh?: boolean } = {}) =>
      apiClient.post<StripeLink>(refresh ? '/stripe/connect/refresh' : '/stripe/connect/start'),
  });
}

/** Return page: re-reads the account from Stripe and stores readiness. */
export function useSyncStripeConnect() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<StripeConnectStatus>('/stripe/connect/sync'),
    onSuccess: (status) => {
      queryClient.setQueryData(STRIPE_CONNECT_QUERY_KEY, status);
      return queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    },
  });
}

/** Express dashboard login link (C11). */
export function useStripeDashboardLink() {
  return useMutation({
    mutationFn: () => apiClient.post<StripeLink>('/stripe/connect/dashboard'),
  });
}
