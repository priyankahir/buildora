import type { Metadata } from 'next';
import { VendorsList } from '@/features/vendors/vendors-list';

export const metadata: Metadata = { title: 'Vendors & contractors' };

export default function VendorsPage() {
  return <VendorsList />;
}
