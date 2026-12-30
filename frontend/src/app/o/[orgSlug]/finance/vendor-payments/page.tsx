import type { Metadata } from 'next';
import { VendorPaymentsList } from '@/features/payables/vendor-payments-list';

export const metadata: Metadata = { title: 'Vendor payments' };

export default function Page() {
  return <VendorPaymentsList />;
}
