import type { Metadata } from 'next';
import { CustomersList } from '@/features/customers/customers-list';

export const metadata: Metadata = { title: 'New customer' };

/**
 * Target of the header's "New → Customer" shortcut: the customers list with the create
 * dialog already open. (Without this page, "new" would be read as a customer id.)
 */
export default function NewCustomerPage() {
  return <CustomersList startCreating />;
}
