import { apiClient } from '@guestrole/api-client';
import type {
  AdminAuditPage,
  AdminAuditQuery,
  AdminCreatorDetail,
  AdminIdentity,
  AdminLoginInput,
  AdminMaterialsView,
  AdminOrderAction,
  AdminOrderDetail,
  AdminPayoutRecord,
  AdminPayoutRetryResult,
  AdminProjectDetail,
  AdminReason,
  AdminRecordPayoutInput,
  AdminSearchResult,
  AdminSession,
} from '@guestrole/types';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ADMIN_QUERY_KEY } from './keys';

/*
 * Admin console (GR-32). Anyone who is not a signed-in admin gets 404 from every route but sign-in: treat a 404
 * from useAdminSession as "show the sign-in form". Every action takes a reason and invalidates the admin views.
 */

export function useAdminSession() {
  return useQuery({
    queryKey: [...ADMIN_QUERY_KEY, 'session'],
    queryFn: () => apiClient.get<{ admin: AdminIdentity }>('/admin/session'),
    retry: false,
  });
}

export function useAdminSignIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AdminLoginInput) => apiClient.post<AdminSession>('/admin/session', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ADMIN_QUERY_KEY }),
  });
}

export function useAdminSignOut() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.delete<{ ok: true }>('/admin/session'),
    onSuccess: () => qc.removeQueries({ queryKey: ADMIN_QUERY_KEY }),
  });
}

/** Exact match: email, slug, project title or short ID, order ID or Stripe payment intent. At least 2 characters. */
export function useAdminSearch(q: string) {
  const query = q.trim();
  return useQuery({
    queryKey: [...ADMIN_QUERY_KEY, 'search', query],
    queryFn: () => apiClient.get<AdminSearchResult>('/admin/search', { params: { q: query } }),
    enabled: query.length >= 2,
    placeholderData: keepPreviousData,
  });
}

export function useAdminCreator(id: string | undefined) {
  return useQuery({
    queryKey: [...ADMIN_QUERY_KEY, 'creator', id],
    queryFn: () => apiClient.get<AdminCreatorDetail>(`/admin/creators/${id}`),
    enabled: Boolean(id),
  });
}

export function useAdminProject(id: string | undefined) {
  return useQuery({
    queryKey: [...ADMIN_QUERY_KEY, 'project', id],
    queryFn: () => apiClient.get<AdminProjectDetail>(`/admin/projects/${id}`),
    enabled: Boolean(id),
  });
}

export function useAdminOrder(id: string | undefined) {
  return useQuery({
    queryKey: [...ADMIN_QUERY_KEY, 'order', id],
    queryFn: () => apiClient.get<AdminOrderDetail>(`/admin/orders/${id}`),
    enabled: Boolean(id),
  });
}

export function useAdminAudit(query: AdminAuditQuery = {}) {
  return useQuery({
    queryKey: [...ADMIN_QUERY_KEY, 'audit', query],
    queryFn: () => apiClient.get<AdminAuditPage>('/admin/audit', { params: query }),
    placeholderData: keepPreviousData,
  });
}

function useAdminMutation<TInput, TResult>(fn: (input: TInput) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: ADMIN_QUERY_KEY }),
  });
}

/** Resend, reissue or revoke a link, or refund, on one order. */
export function useAdminOrderAction(orderId: string) {
  return useAdminMutation(({ action, ...body }: AdminOrderAction & AdminReason) =>
    apiClient.post<Record<string, unknown>>(`/admin/orders/${orderId}/${action}`, body),
  );
}

export function useAdminCancelProject(projectId: string) {
  return useAdminMutation((input: AdminReason) =>
    apiClient.post<{ cancelled: true; refunds: number }>(
      `/admin/projects/${projectId}/cancel`,
      input,
    ),
  );
}

export function useAdminRestrictCreator(creatorId: string) {
  return useAdminMutation(({ restricted, ...body }: AdminReason & { restricted: boolean }) =>
    apiClient.post<{ restricted: boolean; releasedCheckouts?: number }>(
      `/admin/creators/${creatorId}/${restricted ? 'restrict' : 'unrestrict'}`,
      body,
    ),
  );
}

export function useAdminRecordPayout(creatorId: string) {
  return useAdminMutation((input: AdminRecordPayoutInput) =>
    apiClient.post<AdminPayoutRecord>(`/admin/creators/${creatorId}/payouts`, input),
  );
}

export function useAdminMarkPayoutPaid() {
  return useAdminMutation(
    ({ payoutId, ...body }: AdminReason & { payoutId: string; stripeTransferId?: string }) =>
      apiClient.post<AdminPayoutRecord>(`/admin/payouts/${payoutId}/paid`, body),
  );
}

/** Pauses or resumes automatic payouts for a creator (GR-40). */
export function useAdminPausePayouts(creatorId: string) {
  return useAdminMutation(({ paused, ...body }: AdminReason & { paused: boolean }) =>
    apiClient.post<{ payoutsPaused: boolean }>(
      `/admin/creators/${creatorId}/payouts/${paused ? 'pause' : 'resume'}`,
      body,
    ),
  );
}

/** Holds one order's earnings out of payouts, or releases the hold (GR-40). */
export function useAdminPayoutHold(orderId: string) {
  return useAdminMutation((input: AdminReason & { held: boolean }) =>
    apiClient.post<{ payoutStatus: string }>(`/admin/orders/${orderId}/payout-hold`, input),
  );
}

/** Retries a failed automatic payout now (GR-40). */
export function useAdminRetryPayout() {
  return useAdminMutation(({ payoutId, ...body }: AdminReason & { payoutId: string }) =>
    apiClient.post<AdminPayoutRetryResult>(`/admin/payouts/${payoutId}/retry`, body),
  );
}

/** The logged View materials action: returns 5-minute links. */
export function useAdminViewMaterials(participantId: string) {
  return useMutation({
    mutationFn: (input: AdminReason) =>
      apiClient.post<AdminMaterialsView>(
        `/admin/participants/${participantId}/materials/view`,
        input,
      ),
  });
}
