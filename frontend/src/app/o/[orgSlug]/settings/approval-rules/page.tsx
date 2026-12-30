import type { Metadata } from 'next';
import { ApprovalRulesSettings } from '@/features/approvals/approval-rules-settings';

export const metadata: Metadata = { title: 'Approval rules' };

export default function ApprovalRulesPage() {
  return <ApprovalRulesSettings />;
}
