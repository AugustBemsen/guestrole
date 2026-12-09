import { apiClient } from '@guestrole/api-client';
import type {
  CancelCheckoutResult,
  CheckoutResult,
  GiftCheckoutInput,
  GiftManageView,
  GiftResendResult,
} from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GIFT_MANAGE_QUERY_KEY } from './keys';

/**
 * F05 gift variant (GR-29): reserves a spot and returns the Stripe Checkout URL
 * (`window.location.assign(result.url)`). Keep `checkoutKey` for the whole form session.
 */
export function useGiftCheckout() {
  return useMutation({
    mutationFn: (input: GiftCheckoutInput) =>
      apiClient.post<CheckoutResult>('/gifts/checkout', input),
  });
}

/** Back from Stripe with `?cancelled=1&k={checkoutKey}`: releases the reserved spot. */
export function useCancelGiftCheckout() {
  return useMutation({
    mutationFn: (checkoutKey: string) =>
      apiClient.post<CancelCheckoutResult>('/gifts/checkout/cancel', { checkoutKey }),
  });
}

/** F07: the buyer's private gift page. 404 `link_invalid` for an unknown token. */
export function useGiftManage(token: string | undefined) {
  return useQuery({
    queryKey: [...GIFT_MANAGE_QUERY_KEY, token],
    queryFn: () => apiClient.get<GiftManageView>(`/gifts/manage/${encodeURIComponent(token!)}`),
    enabled: Boolean(token),
    retry: false,
  });
}

/** F07 "Resend email": G01 to the buyer again, at most once an hour. */
export function useResendGiftEmail(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient.post<GiftResendResult>(`/gifts/manage/${encodeURIComponent(token)}/resend`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...GIFT_MANAGE_QUERY_KEY, token] }),
  });
}
