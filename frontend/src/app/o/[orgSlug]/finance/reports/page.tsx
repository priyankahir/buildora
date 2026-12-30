import type { Metadata } from 'next';
import { FinanceReports } from '@/features/finance/reports';

export const metadata: Metadata = { title: 'Financial reports' };

export default function Page() {
  return <FinanceReports />;
}
