'use client';

import { useQuery } from '@tanstack/react-query';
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
import { useApiMutation } from '@/lib/query';
import { orgKeys } from '@/features/organizations/api';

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
  return useApiMutation({
    mutationFn: (input: LoginInput) =>
      apiData<MeDto | MfaRequiredDto>('/auth/login', { method: 'POST', body: input }),
    onSuccess: (result, _input, queryClient) => {
      if (isMfaRequired(result)) return;
      queryClient.clear(); // never keep another user's cached data
      queryClient.setQueryData(authKeys.me, result);
    },
  });
}

/** Second sign-in step (authenticator or recovery code). */
export function useVerifyMfa() {
  return useApiMutation({
    mutationFn: (input: MfaVerifyInput) =>
      apiData<MeDto>('/auth/mfa/verify', { method: 'POST', body: input }),
    onSuccess: (me, _input, queryClient) => {
      queryClient.clear();
      queryClient.setQueryData(authKeys.me, me);
    },
  });
}

export function useMfaStatus() {
  return useQuery({ queryKey: authKeys.mfa, queryFn: () => apiData<MfaStatusDto>('/me/mfa') });
}

export function useBeginMfaSetup() {
  return useApiMutation({
    mutationFn: () => apiData<MfaSetupDto>('/me/mfa/setup', { method: 'POST' }),
  });
}

/** Two-factor changes: refresh the factor status and the user (`mfaEnabled`). */
function useMfaMutation<TVars, TResult>(mutationFn: (vars: TVars) => Promise<TResult>) {
  return useApiMutation({
    mutationFn,
    invalidates: [authKeys.mfa, { queryKey: authKeys.me, exact: true }],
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
  return useApiMutation({
    mutationFn: () => apiRequest<void>('/auth/logout', { method: 'POST' }),
    // Signed out even if the request failed: never keep the user's cached data.
    onSettled: (_data, _error, _vars, _result, context) => {
      context.client.clear();
    },
  });
}

export function useRegister() {
  return useApiMutation({
    mutationFn: (input: RegisterInput) =>
      apiData<{ message: string }>('/auth/register', { method: 'POST', body: input }),
  });
}

export function useVerifyEmail() {
  return useApiMutation({
    mutationFn: (token: string) =>
      apiData<{ verified: true }>('/auth/email/verify', { method: 'POST', body: { token } }),
    invalidates: [authKeys.me],
  });
}

export function useResendVerification() {
  return useApiMutation({
    mutationFn: (email: string) =>
      apiData<{ message: string }>('/auth/email/resend', { method: 'POST', body: { email } }),
  });
}

export function useForgotPassword() {
  return useApiMutation({
    mutationFn: (email: string) =>
      apiData<{ message: string }>('/auth/password/forgot', { method: 'POST', body: { email } }),
  });
}

export function useResetPassword() {
  return useApiMutation({
    mutationFn: (input: { token: string; password: string }) =>
      apiRequest<void>('/auth/password/reset', { method: 'POST', body: input }),
  });
}

export function useChangePassword() {
  return useApiMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) =>
      apiRequest<void>('/me/password', { method: 'POST', body: input }),
    invalidates: [authKeys.sessions],
  });
}

/**
 * Save the signed-in user's name and phone (PATCH /me). The answer replaces the cached
 * user, so the header and workspace show the new name straight away.
 */
export function useUpdateProfile() {
  return useApiMutation({
    mutationFn: (input: UpdateProfileInput) =>
      apiData<MeDto>('/me', { method: 'PATCH', body: input }),
    onSuccess: (me, _input, queryClient) => {
      queryClient.setQueryData(authKeys.me, me);
    },
    invalidates: [{ queryKey: authKeys.me, exact: true }],
  });
}

export function useSessions() {
  return useQuery({
    queryKey: authKeys.sessions,
    queryFn: () => apiData<SessionDto[]>('/me/sessions'),
  });
}

export function useRevokeSession() {
  return useApiMutation({
    mutationFn: (sessionId: string) =>
      apiRequest<void>(`/me/sessions/${sessionId}`, { method: 'DELETE' }),
    invalidates: [authKeys.sessions],
  });
}

export function useRevokeOtherSessions() {
  return useApiMutation({
    mutationFn: () =>
      apiData<{ revoked: number }>('/me/sessions/revoke-others', { method: 'POST' }),
    invalidates: [authKeys.sessions],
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
  return useApiMutation({
    mutationFn: (token: string) =>
      apiData<{ organizationId: string; slug: string }>(`/invitations/${token}/accept`, {
        method: 'POST',
      }),
    invalidates: [orgKeys.mine],
  });
}
