import type { Metadata } from 'next';
import { SelectOrganization } from '@/features/organizations/select-organization';

export const metadata: Metadata = { title: 'Choose a workspace' };

export default function SelectOrganizationPage() {
  return <SelectOrganization />;
}
