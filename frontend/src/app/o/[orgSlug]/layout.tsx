import type { ReactNode } from 'react';
import { WorkspaceGate } from '@/features/workspace/workspace-gate';

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  return <WorkspaceGate slug={orgSlug}>{children}</WorkspaceGate>;
}
