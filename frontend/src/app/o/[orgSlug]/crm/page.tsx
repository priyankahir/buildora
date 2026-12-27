import type { Metadata } from 'next';
import { CrmHome } from '@/features/crm/crm-home';
import { parseCrmTab } from '@/features/crm/tabs';

export const metadata: Metadata = { title: 'CRM & Leads' };

/** ?tab=follow-ups or ?tab=site-visits opens that tab (links from elsewhere in the app). */
export default async function CrmPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tab } = await searchParams;
  return <CrmHome initialTab={parseCrmTab(tab)} />;
}
