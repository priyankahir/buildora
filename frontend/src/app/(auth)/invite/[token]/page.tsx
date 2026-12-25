import type { Metadata } from 'next';
import { InvitationPanel } from '@/features/auth/invitation-panel';

export const metadata: Metadata = { title: 'Invitation' };

export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <InvitationPanel token={token} />;
}
