import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalRequestDto, ApprovalRuleDto, RoleDto } from '@buildora/shared';
import { expectNoA11yViolations } from '@/test/a11y';
import {
  apiError,
  calls,
  json,
  renderWithProviders,
  workspaceWith,
  type FetchMock,
} from '@/features/customers/__tests__/fixtures';
import { ApprovalCard } from '../approval-card';
import { ApprovalRulesSettings } from '../approval-rules-settings';
import { ApprovalsInbox } from '../approvals-inbox';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/o/sunrise-builders/approvals',
}));

const ROLE_CM = '01900000-0000-7000-8000-0000000000b1';
const ROLE_OWNER = '01900000-0000-7000-8000-0000000000b2';
const ROLE_ACCOUNTANT = '01900000-0000-7000-8000-0000000000b3';

const role = (id: string, name: string, canAct: boolean): RoleDto => ({
  id,
  name,
  description: null,
  isSystem: true,
  systemKey: null,
  permissions: canAct ? ['approval.act'] : ['finance.invoice.view'],
  memberCount: 1,
});
const roles = [
  role(ROLE_CM, 'Construction Manager', true),
  role(ROLE_OWNER, 'Organization Owner', true),
  role(ROLE_ACCOUNTANT, 'Accountant', false),
];

const rule: ApprovalRuleDto = {
  id: '01900000-0000-7000-8000-0000000000c1',
  name: 'Large adjustments',
  entityType: 'STOCK_ADJUSTMENT',
  minAmount: '10000.00',
  project: null,
  steps: [
    { stepNo: 1, role: { id: ROLE_CM, name: 'Construction Manager' } },
    { stepNo: 2, role: { id: ROLE_OWNER, name: 'Organization Owner' } },
  ],
  archivedAt: null,
  version: 2,
  createdAt: '2026-12-28T05:00:00.000Z',
};

const request: ApprovalRequestDto = {
  id: '01900000-0000-7000-8000-0000000000e1',
  entityType: 'STOCK_ADJUSTMENT',
  entityId: '01900000-0000-7000-8000-0000000000d1',
  entityLabel: 'ADJ-00007',
  amount: '48000.00',
  project: null,
  status: 'PENDING',
  ruleName: 'Large adjustments',
  currentStep: 2,
  steps: [
    {
      stepNo: 1,
      approverLabel: 'Construction Manager',
      status: 'APPROVED',
      actedBy: { id: 'm3', name: 'Charu Construction' },
      actedAt: '2026-12-29T06:30:00.000Z',
      comment: 'Counted with the site team',
    },
    {
      stepNo: 2,
      approverLabel: 'Organization Owner',
      status: 'PENDING',
      actedBy: null,
      actedAt: null,
      comment: null,
    },
  ],
  requestedBy: { id: 'm2', name: 'Isha Inventory' },
  createdAt: '2026-12-29T05:00:00.000Z',
  decidedAt: null,
  canAct: true,
  version: 2,
};

const MANAGER = workspaceWith(['org.settings.view', 'org.settings.manage', 'approval.act']);
const STAFF = workspaceWith(['approval.act']);

describe('approvals', { timeout: 15_000 }, () => {
  const fetchMock: FetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    push.mockReset();
    fetchMock.mockImplementation((url, init) => {
      const parsed = new URL(url, 'http://buildora.test');
      const path = parsed.pathname;
      const method = init?.method ?? 'GET';
      if (path.endsWith('/approval-rules') && method === 'POST') {
        return json({ data: { ...rule, id: 'new' } }, 201);
      }
      if (path.endsWith('/approval-rules')) return json({ data: [rule] });
      if (path.endsWith('/organization/roles')) return json({ data: roles });
      if (path.endsWith('/decision')) {
        return json({ data: { ...request, status: 'REJECTED', currentStep: null } });
      }
      if (path.endsWith('/approvals')) {
        const scope = parsed.searchParams.get('scope');
        return json({
          data: scope === 'mine' ? [request] : [],
          meta: { pageSize: 50, hasMore: false, nextCursor: null },
        });
      }
      if (path.endsWith('/projects')) {
        return json({ data: [], meta: { pageSize: 100, hasMore: false, nextCursor: null } });
      }
      return apiError(404, 'NOT_FOUND');
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists what waits for me and opens the document', async () => {
    const user = userEvent.setup();
    const { container } = renderWithProviders(<ApprovalsInbox />, { workspace: STAFF });
    const row = (await screen.findByText('ADJ-00007')).closest('tr');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText('Organization Owner')).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText(/step 2 of 2/)).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText('₹48,000.00')).toBeInTheDocument();
    // "All" is for settings managers only.
    expect(screen.queryByRole('tab', { name: 'All' })).not.toBeInTheDocument();
    await user.click(row as HTMLElement);
    expect(push).toHaveBeenCalledWith(
      `/o/sunrise-builders/inventory/movements/${request.entityId}`,
    );
    await expectNoA11yViolations(container);
  });

  it('shows every step with who decided, and asks for a reason to reject', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ApprovalCard approval={request} approveDescription="Stock changes now." />,
      { workspace: STAFF },
    );
    const steps = screen.getByRole('list', { name: 'Approval steps' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(2);
    expect(within(steps).getByText(/Charu Construction/)).toBeInTheDocument();
    expect(within(steps).getByText('“Counted with the site team”')).toBeInTheDocument();
    expect(screen.getByText('Waiting for approval — step 2 of 2')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Reject/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject ADJ-00007' });
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    expect(await within(dialog).findByText('Give a reason for rejecting')).toBeInTheDocument();
    expect(calls(fetchMock).filter((c) => c.method === 'POST')).toEqual([]);

    await user.type(within(dialog).getByLabelText(/Reason/), 'Wrong bay');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() => {
      expect(calls(fetchMock).filter((c) => c.method === 'POST')).toEqual([
        expect.objectContaining({
          path: `/approvals/${request.id}/decision`,
          body: { decision: 'REJECT', comment: 'Wrong bay', version: 2 },
        }),
      ]);
    });
  });

  it('offers no decision when it is not the member’s turn', () => {
    renderWithProviders(
      <ApprovalCard approval={{ ...request, canAct: false }} approveDescription="x" />,
      { workspace: STAFF },
    );
    expect(screen.getByText('Waiting for: Organization Owner.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve|Reject/ })).not.toBeInTheDocument();
  });

  it('shows rules by document type with their steps and the default', async () => {
    const { container } = renderWithProviders(<ApprovalRulesSettings />, { workspace: MANAGER });
    const steps = await screen.findByRole('list', { name: 'Steps of Large adjustments' });
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Step 1: Construction Manager', 'Step 2: Organization Owner']);
    expect(screen.getByText('From ₹10,000.00 · All projects')).toBeInTheDocument();
    expect(
      screen.getByText('Otherwise: one person with “Approve purchase orders”.'),
    ).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('adds a rule with ordered steps and warns about roles that cannot act', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ApprovalRulesSettings />, { workspace: MANAGER });
    await user.click(await screen.findByRole('button', { name: /Add rule/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an approval rule' });
    expect(within(dialog).getByRole('button', { name: 'Remove step 1' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/^Name/), 'Big orders');
    await user.clear(within(dialog).getByLabelText(/From amount/));
    await user.type(within(dialog).getByLabelText(/From amount/), '500000');

    await user.click(within(dialog).getByRole('combobox', { name: /Step 1: role/ }));
    await user.click(await screen.findByRole('option', { name: 'Accountant' }));
    expect(within(dialog).getByText(/lacks “Act on approval requests”/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('combobox', { name: /Step 1: role/ }));
    await user.click(await screen.findByRole('option', { name: 'Construction Manager' }));
    await user.click(within(dialog).getByRole('button', { name: /Add step/ }));
    await user.click(within(dialog).getByRole('combobox', { name: /Step 2: role/ }));
    await user.click(await screen.findByRole('option', { name: 'Organization Owner' }));

    await user.click(within(dialog).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => {
      expect(calls(fetchMock).filter((c) => c.method === 'POST')).toEqual([
        expect.objectContaining({
          path: '/approval-rules',
          body: {
            name: 'Big orders',
            entityType: 'STOCK_ADJUSTMENT',
            minAmount: '500000',
            projectId: null,
            steps: [{ roleId: ROLE_CM }, { roleId: ROLE_OWNER }],
          },
        }),
      ]);
    });
  });

  it('readers of settings see the rules but cannot change them', async () => {
    renderWithProviders(<ApprovalRulesSettings />, {
      workspace: workspaceWith(['org.settings.view']),
    });
    expect(await screen.findByText('Large adjustments')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add rule|Actions for/ })).not.toBeInTheDocument();
  });
});
