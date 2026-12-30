import type { Metadata } from 'next';
import { BillsList } from '@/features/payables/bills-list';

export const metadata: Metadata = { title: 'Vendor bills' };

export default function Page() {
  return <BillsList />;
}
