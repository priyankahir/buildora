import type { Metadata } from 'next';
import { AccountsSettings } from '@/features/finance/accounts-settings';

export const metadata: Metadata = { title: 'Chart of accounts' };

export default function Page() {
  return <AccountsSettings />;
}
