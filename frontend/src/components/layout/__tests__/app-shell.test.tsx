import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { sampleOrganizations, sampleWorkspace } from '@/features/preview/sample-data';
import { expectNoA11yViolations } from '@/test/a11y';
import { AppShell } from '../app-shell';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/o/sunrise-builders/properties',
  useRouter: () => ({ push }),
}));

function renderShell(
  role: 'ORG_OWNER' | 'SALES_EXECUTIVE' = 'ORG_OWNER',
  onOrganizationChange = vi.fn(),
) {
  return render(
    <TooltipProvider>
      <AppShell
        workspace={sampleWorkspace(role)}
        breadcrumbs={[{ label: 'Properties & Inventory' }]}
        onOrganizationChange={onOrganizationChange}
      >
        <h1>Page content</h1>
      </AppShell>
    </TooltipProvider>,
  );
}

describe('AppShell', () => {
  it('marks the current module in the sidebar', () => {
    renderShell();
    // The breadcrumb's current page also has role="link"; check the sidebar entry.
    const nav = screen
      .getAllByRole('link', { name: 'Properties & Inventory' })
      .find((el) => el.getAttribute('href') === '/o/sunrise-builders/properties');
    expect(nav).toBeDefined();
    expect(nav).toHaveAttribute('aria-current', 'page');
  });

  it('shows only permitted modules (cosmetic — the API enforces)', () => {
    renderShell('SALES_EXECUTIVE');
    expect(screen.getByRole('link', { name: 'CRM & Leads' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Roles & Permissions' })).not.toBeInTheDocument();
  });

  it('lists Projects for a member whose only access is a project-scoped role', () => {
    const base = sampleWorkspace('ORG_OWNER');
    const workspace = {
      ...base,
      context: {
        ...base.context,
        permissions: [],
        projectPermissions: { p1: ['project.view' as const, 'property.view' as const] },
      },
    };
    render(
      <TooltipProvider>
        <AppShell workspace={workspace} onOrganizationChange={vi.fn()}>
          <h1>Page content</h1>
        </AppShell>
      </TooltipProvider>,
    );
    expect(screen.getByRole('link', { name: 'Projects' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Roles & Permissions' })).not.toBeInTheDocument();
  });

  it('switches organization through the switcher', async () => {
    const user = userEvent.setup();
    const onOrganizationChange = vi.fn();
    renderShell('ORG_OWNER', onOrganizationChange);

    await user.click(screen.getByRole('button', { name: /switch organization/i }));
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('Green Valley Developers')]),
    );
    await user.click(within(menu).getByRole('menuitem', { name: /green valley/i }));
    expect(onOrganizationChange).toHaveBeenCalledWith(sampleOrganizations[1]);
  });

  it('opens global search with Ctrl+K and navigates', async () => {
    const user = userEvent.setup();
    renderShell();
    await user.keyboard('{Control>}k{/Control}');
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('combobox'), 'roles');
    await user.keyboard('{Enter}');
    expect(push).toHaveBeenCalledWith('/o/sunrise-builders/settings/roles');
  });

  it('has a skip link and no detectable accessibility violations', async () => {
    const { container } = renderShell();
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute(
      'href',
      '#main-content',
    );
    await expectNoA11yViolations(container);
  });
});
