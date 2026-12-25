'use client';

import { Hammer } from 'lucide-react';
import { NAV_SECTIONS } from '@/components/layout/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';

const PHASE_BY_SECTION: Record<string, string> = {
  projects: 'Phase 6',
  properties: 'Phase 6',
  crm: 'Phase 6',
  bookings: 'Phase 6',
  customers: 'Phase 6',
  finance: 'Phases 6–7',
  construction: 'Phase 7',
  inventory: 'Phase 7',
  procurement: 'Phase 7',
  vendors: 'Phase 7',
  hr: 'Phase 8',
  legal: 'Phase 8',
  reports: 'Phase 8',
  tasks: 'Phase 7',
  notifications: 'Phase 9',
  roles: 'Phase 5',
};

export function ComingSoon({ section }: { section: string }) {
  const item = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.path === `/${section}`);
  const title = item?.label ?? 'Coming soon';
  return (
    <div className="space-y-6">
      <PageHeader title={title} />
      <div className="rounded-lg border bg-card">
        <EmptyState
          icon={item?.icon ?? Hammer}
          title="This module is on the way"
          description={`${title} is planned for ${PHASE_BY_SECTION[section] ?? 'a later phase'} of the Buildora roadmap.`}
        />
      </div>
    </div>
  );
}
