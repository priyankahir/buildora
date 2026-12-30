import type { Metadata } from 'next';
import { ClaimDetail } from '@/features/payables/claim-detail';

export const metadata: Metadata = { title: 'Expense claim' };

export default async function Page({ params }: { params: Promise<{ claimId: string }> }) {
  const { claimId } = await params;
  return <ClaimDetail claimId={claimId} />;
}
