import type { Metadata } from 'next';
import { CrmHome } from '@/features/crm/crm-home';

export const metadata: Metadata = { title: 'New lead' };

/**
 * Target of the header's "New → Lead" shortcut: the CRM page with the create dialog
 * already open. (Without this page, "new" would be read as a lead id.)
 */
export default function NewLeadPage() {
  return <CrmHome startCreating />;
}
