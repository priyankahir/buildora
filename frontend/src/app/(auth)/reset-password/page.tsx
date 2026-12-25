import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/features/auth/token-pages';

export const metadata: Metadata = { title: 'Choose a new password' };

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const token = (await searchParams)['token'];
  return (
    <ResetPasswordForm token={typeof token === 'string' && TOKEN.test(token) ? token : null} />
  );
}
