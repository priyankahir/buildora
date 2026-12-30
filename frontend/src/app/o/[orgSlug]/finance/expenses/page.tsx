import type { Metadata } from 'next';
import { ClaimsList } from '@/features/payables/claims-list';

export const metadata: Metadata = { title: 'Expense claims' };

export default function Page() {
  return <ClaimsList />;
}
