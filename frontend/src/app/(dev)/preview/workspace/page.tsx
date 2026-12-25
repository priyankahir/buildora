import type { Metadata } from 'next';
import { assertDevelopmentOnly } from '../../dev-only';
import { WorkspacePreview } from './workspace-preview';

export const metadata: Metadata = { title: 'Workspace preview' };

/** Development preview of the app shell with SAMPLE data (no API calls). */
export default function WorkspacePreviewPage() {
  assertDevelopmentOnly();
  return <WorkspacePreview />;
}
