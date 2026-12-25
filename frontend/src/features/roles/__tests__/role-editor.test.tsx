import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { getSystemRoleTemplate, type RoleDto } from '@buildora/shared';
import { sampleWorkspace } from '@/features/preview/sample-data';
import { WorkspaceProvider } from '@/features/workspace/workspace-context';
import { RoleEditorDialog } from '../role-editor';

function renderEditor(roleKey: 'ORG_OWNER' | 'SALES_EXECUTIVE', role: RoleDto | null) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkspaceProvider value={sampleWorkspace(roleKey)}>
        <RoleEditorDialog open role={role} onClose={() => undefined} />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
}

const ownerRole: RoleDto = {
  id: 'r1',
  name: 'Organization Owner',
  description: 'Full control',
  isSystem: true,
  systemKey: 'ORG_OWNER',
  permissions: [...getSystemRoleTemplate('ORG_OWNER').permissions],
  memberCount: 1,
};

// The permission matrix renders ~100 checkboxes; give jsdom headroom on busy CI machines.
describe('RoleEditorDialog', { timeout: 15_000 }, () => {
  it('disables permissions the editor does not hold (cannot grant what you lack)', () => {
    renderEditor('SALES_EXECUTIVE', null);
    const group = screen.getByRole('group', { name: 'Permissions' });
    const held = within(group).getByText('crm.lead.create').closest('label')!;
    const notHeld = within(group).getByText('org.billing.manage').closest('label')!;
    expect(within(held).getByRole('checkbox')).toBeEnabled();
    expect(within(notHeld).getByRole('checkbox')).toBeDisabled();
  });

  it('shows the Owner role read-only', () => {
    renderEditor('ORG_OWNER', ownerRole);
    expect(screen.getByLabelText(/^name/i)).toBeDisabled();
    const group = screen.getByRole('group', { name: 'Permissions' });
    expect(
      within(group)
        .getAllByRole('checkbox')
        .every((c) => c.hasAttribute('disabled')),
    ).toBe(true);
    expect(screen.getByText(/cannot be changed/i)).toBeInTheDocument();
  });
});
