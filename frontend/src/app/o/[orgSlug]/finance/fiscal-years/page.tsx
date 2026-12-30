import type { Metadata } from 'next';
import { FiscalYears } from '@/features/finance/fiscal-years';

export const metadata: Metadata = { title: 'Fiscal years' };

export default function Page() {
  return <FiscalYears />;
}
