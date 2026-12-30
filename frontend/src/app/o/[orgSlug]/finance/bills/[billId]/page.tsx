import type { Metadata } from 'next';
import { BillDetail } from '@/features/payables/bill-detail';

export const metadata: Metadata = { title: 'Vendor bill' };

export default async function Page({ params }: { params: Promise<{ billId: string }> }) {
  const { billId } = await params;
  return <BillDetail billId={billId} />;
}
