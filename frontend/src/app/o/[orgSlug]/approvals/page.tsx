import type { Metadata } from 'next';
import { ApprovalsInbox } from '@/features/approvals/approvals-inbox';

export const metadata: Metadata = { title: 'Approvals' };

export default function ApprovalsPage() {
  return <ApprovalsInbox />;
}
