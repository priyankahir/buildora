import type { Metadata } from 'next';
import { JournalsList } from '@/features/finance/journals-list';

export const metadata: Metadata = { title: 'Journal' };

export default function Page() {
  return <JournalsList />;
}
