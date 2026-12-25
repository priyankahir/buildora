import type { Metadata } from 'next';
import { LoginForm } from '@/features/auth/login-form';
import { safeNextPath } from '@/lib/navigation';

export const metadata: Metadata = { title: 'Sign in' };

const NOTICES: Record<string, string> = {
  'password-reset': 'Your password was changed. Sign in with the new password.',
  verified: 'Email verified. You can sign in now.',
  'signed-out': 'You have been signed out.',
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const notice = typeof params['notice'] === 'string' ? NOTICES[params['notice']] : undefined;
  return <LoginForm next={safeNextPath(params['next'])} notice={notice} />;
}
