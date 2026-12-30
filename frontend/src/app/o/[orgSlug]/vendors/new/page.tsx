import type { Metadata } from 'next';
import { VendorsList } from '@/features/vendors/vendors-list';

export const metadata: Metadata = { title: 'New vendor' };

/** Target of the header's "New → Vendor" shortcut: the list with the create dialog open. */
export default function NewVendorPage() {
  return <VendorsList startCreating />;
}
