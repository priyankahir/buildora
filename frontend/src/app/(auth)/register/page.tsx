import type { Metadata } from 'next';
import { RegisterForm } from '@/features/auth/register-form';

export const metadata: Metadata = { title: 'Create account' };

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const invite =
    typeof params['invite'] === 'string' && TOKEN.test(params['invite'])
      ? params['invite']
      : undefined;
  const email = typeof params['email'] === 'string' ? params['email'].slice(0, 254) : undefined;
  return <RegisterForm invitationToken={invite} email={email} />;
}
