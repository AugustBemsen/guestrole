import { apiClient } from '@guestrole/api-client';
import type {
  LoginInput,
  RegisterInput,
  SessionResponse,
  SessionUser,
  VerifyEmailResult,
} from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AUTH_QUERY_KEY, ME_QUERY_KEY } from './keys';

/**
 * The signed-in creator (GR-6). A 401 means signed out; `RequireCreator`
 * redirects to login on error. Session state lives here, not in Zustand.
 */
export function useMe(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: () => apiClient.get<SessionUser>('/auth/me'),
    retry: false,
    enabled: options?.enabled,
  });
}

function useSessionMutation<TInput>(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => apiClient.post<SessionResponse>(path, input),
    onSuccess: (session) => queryClient.setQueryData(ME_QUERY_KEY, session.user),
  });
}

export const useRegister = () => useSessionMutation<RegisterInput>('/auth/register');
export const useLogin = () => useSessionMutation<LoginInput>('/auth/login');

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<{ ok: true }>('/auth/logout'),
    onSettled: () => queryClient.removeQueries({ queryKey: AUTH_QUERY_KEY }),
  });
}

export function useVerifyEmail() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => apiClient.post<VerifyEmailResult>('/auth/verify', { token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }),
  });
}

export function useResendVerification() {
  return useMutation({
    mutationFn: () =>
      apiClient.post<{ sent: boolean; alreadyVerified: boolean }>('/auth/verify/resend'),
  });
}

export function useForgotPassword() {
  return useMutation({
    mutationFn: (email: string) =>
      apiClient.post<{ ok: true; message: string }>('/auth/forgot', { email }),
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: (input: { token: string; password: string }) =>
      apiClient.post<{ ok: true }>('/auth/reset', input),
  });
}
