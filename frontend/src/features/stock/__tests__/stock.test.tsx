import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PermissionKey,
  StockBalanceDto,
  StockDocumentDetailDto,
  WarehouseDto,
} from '@buildora/shared';
import { expectNoA11yViolations } from '@/test/a11y';
import {
  apiError,
  calls,
  json,
  renderWithProviders,
  workspaceWith,
  type FetchMock,
} from '@/features/customers/__tests__/fixtures';
import { sumMoney } from '../format';
import { InventoryHome } from '../inventory-home';
import { StockDocumentDetail } from '../stock-document-detail';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/o/sunrise-builders/inventory',
}));

const DOC_ID = '01900000-0000-7000-8000-0000000000d1';

const main: WarehouseDto = {
  id: '01900000-0000-7000-8000-0000000000w1',
  code: 'MAIN',
  name: 'Central store',
  project: null,
  address: null,
  stockValue: '29400.00',
  archivedAt: null,
  version: 1,
  createdAt: '2026-12-20T04:00:00.000Z',
};

const cementBalance: StockBalanceDto = {
  warehouse: { id: main.id, code: 'MAIN', name: 'Central store' },
  item: {
    id: '01900000-0000-7000-8000-0000000000i1',
    itemCode: 'ITM-00001',
    name: 'Cement OPC 53',
    unit: 'BAG',
    category: 'Cement',
  },
  quantity: '1250.000',
  value: '525000.00',
  averageCost: '420.0000',
};

const APPROVAL_ID = '01900000-0000-7000-8000-0000000000a1';

const adjustment: StockDocumentDetailDto = {
  id: DOC_ID,
  documentNumber: 'ADJ-00001',
  type: 'ADJUSTMENT',
  status: 'PENDING_APPROVAL',
  documentDate: '2026-12-28',
  warehouse: { id: main.id, code: 'MAIN', name: 'Central store' },
  toWarehouse: null,
  project: null,
  reason: 'OPENING_STOCK',
  notes: null,
  totalValue: null,
  lineCount: 1,
  requestedBy: { id: 'm2', name: 'Isha Inventory' },
  createdAt: '2026-12-28T05:00:00.000Z',
  decidedBy: null,
  decidedAt: null,
  rejectionReason: null,
  purchaseOrder: null,
  deliveryNote: null,
  postedAt: null,
  version: 1,
  approval: {
    id: APPROVAL_ID,
    entityType: 'STOCK_ADJUSTMENT',
    entityId: DOC_ID,
    entityLabel: 'ADJ-00001',
    amount: '42000.00',
    project: null,
    status: 'PENDING',
    ruleName: null,
    currentStep: 1,
    steps: [
      {
        stepNo: 1,
        approverLabel: 'Anyone who may approve stock adjustments',
        status: 'PENDING',
        actedBy: null,
        actedAt: null,
        comment: null,
      },
    ],
    requestedBy: { id: 'm2', name: 'Isha Inventory' },
    createdAt: '2026-12-28T05:00:00.000Z',
    decidedAt: null,
    canAct: false,
    version: 3,
  },
  lines: [
    {
      id: '01900000-0000-7000-8000-0000000000l1',
      lineNo: 1,
      item: {
        id: cementBalance.item.id,
        itemCode: 'ITM-00001',
        name: 'Cement OPC 53',
        unit: 'BAG',
      },
      quantity: '100.000',
      direction: 'IN',
      unitCost: '420.0000',
      value: null,
      rejectedQuantity: null,
    },
  ],
};

function member(memberId: string, permissions: PermissionKey[]) {
  const base = workspaceWith(permissions);
  return { ...base, context: { ...base.context, memberId } };
}

const REQUESTER = member('m2', [
  'inventory.view',
  'inventory.stock.adjust',
  'inventory.adjust.approve',
]);
const APPROVER = member('m3', ['inventory.view', 'inventory.adjust.approve']);
const READER = member('m4', ['inventory.view']);

describe('inventory', () => {
  const fetchMock: FetchMock = vi.fn();
  /** What the API says about the viewer (it decides who may act). */
  let viewerCanAct = false;

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    viewerCanAct = false;
    fetchMock.mockImplementation((url, init) => {
      const path = new URL(url, 'http://buildora.test').pathname;
      const method = init?.method ?? 'GET';
      if (path.endsWith('/decision') && method === 'POST') {
        return json({ data: { ...adjustment.approval, status: 'APPROVED', version: 4 } });
      }
      if (path.endsWith(`/stock/documents/${DOC_ID}`)) {
        const approval = adjustment.approval && { ...adjustment.approval, canAct: viewerCanAct };
        return json({ data: { ...adjustment, approval } });
      }
      if (path.endsWith('/stock/warehouses')) return json({ data: [main] });
      if (path.endsWith('/stock/balances')) return json({ data: [cementBalance] });
      return apiError(404, 'NOT_FOUND');
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const postCalls = () => calls(fetchMock).filter((c) => c.method === 'POST');

  it('shows stock in hand with quantities in their unit, accessibly', async () => {
    const { container } = renderWithProviders(<InventoryHome />, { workspace: READER });
    expect(await screen.findByText('1,250 bags')).toBeInTheDocument();
    expect(screen.getByText('Cement OPC 53')).toBeInTheDocument();
    expect(screen.getAllByText('₹5,25,000.00').length).toBeGreaterThan(0);
    // A reader records nothing.
    expect(screen.queryByRole('button', { name: /Record movement/ })).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('offers only the movements the member may record', async () => {
    const user = userEvent.setup();
    renderWithProviders(<InventoryHome />, {
      workspace: member('m5', ['inventory.view', 'inventory.stock.issue']),
    });
    await user.click(await screen.findByRole('button', { name: /Record movement/ }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((i) => i.textContent?.trim()),
    ).toEqual(['Issue to site', 'Return from site']);
  });

  it('explains when the member has no access', () => {
    renderWithProviders(<InventoryHome />, { workspace: member('m6', []) });
    expect(screen.getByText('No access to inventory')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never offers the requester an approval of their own adjustment', async () => {
    renderWithProviders(<StockDocumentDetail documentId={DOC_ID} />, { workspace: REQUESTER });
    expect(
      await screen.findByText('You requested this, so someone else must approve or reject it.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Withdraw/ })).toBeInTheDocument();
  });

  it('lets another approver approve after confirming, with the loaded version', async () => {
    const user = userEvent.setup();
    viewerCanAct = true;
    renderWithProviders(<StockDocumentDetail documentId={DOC_ID} />, { workspace: APPROVER });
    await user.click(await screen.findByRole('button', { name: /Approve/ }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Approve ADJ-00001?' });
    expect(within(confirm).getByText(/cannot be undone/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      expect(postCalls()).toEqual([
        expect.objectContaining({
          path: `/approvals/${APPROVAL_ID}/decision`,
          body: { decision: 'APPROVE', version: 3 },
        }),
      ]);
    });
    expect(screen.queryByRole('button', { name: /Withdraw/ })).not.toBeInTheDocument();
  });

  it('a reader sees the adjustment but cannot decide it', async () => {
    renderWithProviders(<StockDocumentDetail documentId={DOC_ID} />, { workspace: READER });
    expect(
      await screen.findByText('Waiting for: Anyone who may approve stock adjustments.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Approval steps' })).toBeInTheDocument();
    expect(screen.getByText('100 bags')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Approve|Reject|Withdraw/ }),
    ).not.toBeInTheDocument();
  });

  it('sums money exactly in paise', () => {
    expect(sumMoney(['0.10', '0.20'])).toBe('0.30');
    expect(sumMoney(['4271.43', '-0.43', '12600.00'])).toBe('16871.00');
    expect(sumMoney([])).toBe('0.00');
  });
});
