import type { Metadata } from 'next';
import { VerifyEmailPanel } from '@/features/auth/token-pages';

export const metadata: Metadata = { title: 'Verify email' };

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const token = (await searchParams)['token'];
  return <VerifyEmailPanel token={typeof token === 'string' && TOKEN.test(token) ? token : null} />;
}
