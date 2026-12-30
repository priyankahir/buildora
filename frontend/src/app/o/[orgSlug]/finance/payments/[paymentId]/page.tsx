import type { Metadata } from 'next';
import { PaymentDetail } from '@/features/finance/payment-detail';

export const metadata: Metadata = { title: 'Payment' };

export default async function Page({ params }: { params: Promise<{ paymentId: string }> }) {
  const { paymentId } = await params;
  return <PaymentDetail paymentId={paymentId} />;
}
