import type { Metadata } from 'next';
import { JournalDetail } from '@/features/finance/journal-detail';

export const metadata: Metadata = { title: 'Journal entry' };

export default async function Page({ params }: { params: Promise<{ journalId: string }> }) {
  const { journalId } = await params;
  return <JournalDetail journalId={journalId} />;
}
