import { apiClient } from '@guestrole/api-client';
import type { CancelCheckoutResult, CheckoutResult } from '@guestrole/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PARTICIPANT_DRAFT_QUERY_KEY } from './keys';

/** F05 Pay: reserves a spot and returns the Stripe Checkout URL (`window.location.assign(result.url)`). */
export function useCheckout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<CheckoutResult>('/checkout'),
    onSettled: () => queryClient.invalidateQueries({ queryKey: PARTICIPANT_DRAFT_QUERY_KEY }),
  });
}

/**
 * F05 with `?cancelled=1`: releases the reservation so the fan can pay again.
 * `paymentProcessing: true` means the fan already paid (another tab): poll the order status instead.
 */
export function useCancelCheckout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<CancelCheckoutResult>('/checkout/cancel'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PARTICIPANT_DRAFT_QUERY_KEY }),
  });
}
