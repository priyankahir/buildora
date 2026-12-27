import type { Metadata } from 'next';
import { PaymentPlansSettings } from '@/features/bookings/payment-plans-settings';

export const metadata: Metadata = { title: 'Payment plans' };

export default function PaymentPlansPage() {
  return <PaymentPlansSettings />;
}
