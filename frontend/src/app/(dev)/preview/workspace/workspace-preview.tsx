'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { InventoryDemo } from '@/features/preview/inventory-demo';
import { sampleProjects, sampleWorkspace } from '@/features/preview/sample-data';

type PreviewRole = 'ORG_OWNER' | 'SALES_EXECUTIVE' | 'READ_ONLY';

const ROLE_LABELS: Record<PreviewRole, string> = {
  ORG_OWNER: 'Owner',
  SALES_EXECUTIVE: 'Sales Executive',
  READ_ONLY: 'Read Only',
};

export function WorkspacePreview() {
  const [role, setRole] = useState<PreviewRole>('ORG_OWNER');
  const [projectId, setProjectId] = useState<string | null>('p1');

  return (
    <AppShell
      workspace={sampleWorkspace(role)}
      breadcrumbs={[{ label: 'Sunrise Heights' }, { label: 'Properties & Inventory' }]}
      projects={sampleProjects}
      selectedProjectId={projectId}
      onProjectChange={setProjectId}
      onOrganizationChange={(org) => {
        toast.info(`Would open ${org.name} (preview)`);
      }}
      unreadNotifications={3}
    >
      <div className="mb-6 flex flex-wrap items-center gap-2 rounded-lg border border-dashed bg-card p-3 text-[13px]">
        <span className="font-medium">Preview as:</span>
        {(Object.keys(ROLE_LABELS) as PreviewRole[]).map((key) => (
          <Button
            key={key}
            size="sm"
            variant={role === key ? 'default' : 'outline'}
            aria-pressed={role === key}
            onClick={() => {
              setRole(key);
            }}
          >
            {ROLE_LABELS[key]}
          </Button>
        ))}
        <span className="text-muted-foreground">
          Sidebar items and buttons change with permissions. (Cosmetic only; the API enforces.)
        </span>
      </div>
      <InventoryDemo />
    </AppShell>
  );
}
