'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  InvitationPreviewDto,
  LoginInput,
  MeDto,
  MfaRequiredDto,
  MfaSetupDto,
  MfaStatusDto,
  MfaVerifyInput,
  RecoveryCodesDto,
  RegisterInput,
  SessionDto,
  UpdateProfileInput,
} from '@buildora/shared';
import { ApiError, apiData, apiRequest } from '@/lib/api-client';

export const authKeys = {
  me: ['me'] as const,
  sessions: ['me', 'sessions'] as const,
  mfa: ['me', 'mfa'] as const,
  invitation: (token: string) => ['invitation', token] as const,
};

/** The signed-in user, or null when signed out (401 is an answer, not an error). */
export function useMe() {
  return useQuery({
    queryKey: authKeys.me,
    queryFn: async () => {
      try {
        return await apiData<MeDto>('/me');
      } catch (error) {
        if (error instanceof ApiError && error.isUnauthenticated) return null;
        throw error;
      }
    },
    staleTime: 60_000,
  });
}

export function isMfaRequired(result: MeDto | MfaRequiredDto): result is MfaRequiredDto {
  return 'mfaRequired' in result;
}

/** Password step. Answers with the user, or { mfaRequired: true } for the code step. */
export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) =>
      apiData<MeDto | MfaRequiredDto>('/auth/login', { method: 'POST', body: input }),
    onSuccess: (result) => {
      if (isMfaRequired(result)) return;
      queryClient.clear(); // never keep another user's cached data
      queryClient.setQueryData(authKeys.me, result);
    },
  });
}

/** Second sign-in step (authenticator or recovery code). */
export function useVerifyMfa() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: MfaVerifyInput) =>
      apiData<MeDto>('/auth/mfa/verify', { method: 'POST', body: input }),
    onSuccess: (me) => {
      queryClient.clear();
      queryClient.setQueryData(authKeys.me, me);
    },
  });
}

export function useMfaStatus() {
  return useQuery({ queryKey: authKeys.mfa, queryFn: () => apiData<MfaStatusDto>('/me/mfa') });
}

export function useBeginMfaSetup() {
  return useMutation({
    mutationFn: () => apiData<MfaSetupDto>('/me/mfa/setup', { method: 'POST' }),
  });
}

function useMfaMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: authKeys.mfa }),
        queryClient.invalidateQueries({ queryKey: authKeys.me, exact: true }),
      ]);
    },
  });
}

export function useConfirmMfa() {
  return useMfaMutation((code: string) =>
    apiData<RecoveryCodesDto>('/me/mfa/confirm', { method: 'POST', body: { code } }),
  );
}

export function useDisableMfa() {
  return useMfaMutation((input: { password: string; code: string }) =>
    apiRequest<void>('/me/mfa/disable', { method: 'POST', body: input }),
  );
}

export function useRegenerateRecoveryCodes() {
  return useMfaMutation((input: { password: string; code: string }) =>
    apiData<RecoveryCodesDto>('/me/mfa/recovery-codes', { method: 'POST', body: input }),
  );
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<void>('/auth/logout', { method: 'POST' }),
    onSettled: () => {
      queryClient.clear();
    },
  });
}

export function useRegister() {
  return useMutation({
    mutationFn: (input: RegisterInput) =>
      apiData<{ message: string }>('/auth/register', { method: 'POST', body: input }),
  });
}

export function useVerifyEmail() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (token: string) =>
      apiData<{ verified: true }>('/auth/email/verify', { method: 'POST', body: { token } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.me }),
  });
}

export function useResendVerification() {
  return useMutation({
    mutationFn: (email: string) =>
      apiData<{ message: string }>('/auth/email/resend', { method: 'POST', body: { email } }),
  });
}

export function useForgotPassword() {
  return useMutation({
    mutationFn: (email: string) =>
      apiData<{ message: string }>('/auth/password/forgot', { method: 'POST', body: { email } }),
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: (input: { token: string; password: string }) =>
      apiRequest<void>('/auth/password/reset', { method: 'POST', body: input }),
  });
}

export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) =>
      apiRequest<void>('/me/password', { method: 'POST', body: input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.sessions }),
  });
}

/**
 * Save the signed-in user's name and phone (PATCH /me). The answer replaces the cached
 * user, so the header and workspace show the new name straight away.
 */
export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateProfileInput) =>
      apiData<MeDto>('/me', { method: 'PATCH', body: input }),
    onSuccess: async (me) => {
      queryClient.setQueryData(authKeys.me, me);
      await queryClient.invalidateQueries({ queryKey: authKeys.me, exact: true });
    },
  });
}

export function useSessions() {
  return useQuery({
    queryKey: authKeys.sessions,
    queryFn: () => apiData<SessionDto[]>('/me/sessions'),
  });
}

export function useRevokeSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      apiRequest<void>(`/me/sessions/${sessionId}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.sessions }),
  });
}

export function useRevokeOtherSessions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiData<{ revoked: number }>('/me/sessions/revoke-others', { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.sessions }),
  });
}

export function useInvitationPreview(token: string) {
  return useQuery({
    queryKey: authKeys.invitation(token),
    queryFn: () => apiData<InvitationPreviewDto>(`/invitations/${token}`),
    retry: false,
  });
}

export function useAcceptInvitation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (token: string) =>
      apiData<{ organizationId: string; slug: string }>(`/invitations/${token}/accept`, {
        method: 'POST',
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['my-organizations'] }),
  });
}
