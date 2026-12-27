import type { Metadata } from 'next';
import { LeadSourcesSettings } from '@/features/crm/lead-sources-settings';

export const metadata: Metadata = { title: 'Lead sources' };

export default function LeadSourcesPage() {
  return <LeadSourcesSettings />;
}
