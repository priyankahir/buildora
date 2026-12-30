import type { Metadata } from 'next';
import { ClaimsList } from '@/features/payables/claims-list';

export const metadata: Metadata = { title: 'New expense claim' };

/** Target of the header's "New → Expense" shortcut: the claims list with the dialog open. */
export default function Page() {
  return <ClaimsList startCreating />;
}
