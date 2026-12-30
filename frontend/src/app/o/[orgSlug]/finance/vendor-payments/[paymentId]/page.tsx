import type { Metadata } from 'next';
import { VendorPaymentDetail } from '@/features/payables/vendor-payment-detail';

export const metadata: Metadata = { title: 'Vendor payment' };

export default async function Page({ params }: { params: Promise<{ paymentId: string }> }) {
  const { paymentId } = await params;
  return <VendorPaymentDetail paymentId={paymentId} />;
}
