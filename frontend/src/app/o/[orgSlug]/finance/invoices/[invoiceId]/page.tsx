import type { Metadata } from 'next';
import { InvoiceDetail } from '@/features/finance/invoice-detail';

export const metadata: Metadata = { title: 'Demand' };

export default async function Page({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  return <InvoiceDetail invoiceId={invoiceId} />;
}
