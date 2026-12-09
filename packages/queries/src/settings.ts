import { apiClient } from '@guestrole/api-client';
import type {
  AccountDeletionStatus,
  ChangeEmailInput,
  ChangePasswordInput,
  ConfirmEmailChangeResult,
  SessionResponse,
} from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ACCOUNT_DELETION_QUERY_KEY, ME_QUERY_KEY } from './keys';

/** C11: send a confirmation link to a new email. The login email changes only once the link is used. */
export function useChangeEmail() {
  return useMutation({
    mutationFn: (input: ChangeEmailInput) =>
      apiClient.post<{ pendingEmail: string }>('/auth/email', input),
  });
}

/** The page behind the link in the new inbox (`/auth/email/confirm?token=`). 410 when used or expired. */
export function useConfirmEmailChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (token: string) =>
      apiClient.post<ConfirmEmailChangeResult>('/auth/email/confirm', { token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }),
  });
}

/** C11: other sessions end; this one continues with new cookies. */
export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ChangePasswordInput) =>
      apiClient.post<SessionResponse>('/auth/password', input),
    onSuccess: (session) => queryClient.setQueryData(ME_QUERY_KEY, session.user),
  });
}

/** C11: what blocks a deletion request, and whether one was sent. */
export function useAccountDeletion() {
  return useQuery({
    queryKey: ACCOUNT_DELETION_QUERY_KEY,
    queryFn: () => apiClient.get<AccountDeletionStatus>('/creators/me/account/deletion'),
  });
}

/** Ask support to delete the account. 409 `deletion_blocked` lists `blockers`. */
export function useRequestAccountDeletion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<AccountDeletionStatus>('/creators/me/account/deletion'),
    onSuccess: (status) => queryClient.setQueryData(ACCOUNT_DELETION_QUERY_KEY, status),
    onError: () => queryClient.invalidateQueries({ queryKey: ACCOUNT_DELETION_QUERY_KEY }),
  });
}
