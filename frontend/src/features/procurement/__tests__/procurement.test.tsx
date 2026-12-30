import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PermissionKey,
  PurchaseOrderDetailDto,
  PurchaseRequestDetailDto,
  QuotationDto,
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
import { PurchaseOrderDetail } from '../order-detail';
import { ProcurementHome } from '../procurement-home';
import {
  compareDecimal,
  quantityGreater,
  remainingToOrder,
  subtractQuantity,
  trimDecimal,
} from '../quantities';
import { PurchaseRequestDetail } from '../request-detail';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/o/sunrise-builders/procurement',
  useSearchParams: () => new URLSearchParams(),
}));

const id = (n: number) => `01900000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const REQUEST_ID = id(1);
const CEMENT_LINE = id(2);
const STEEL_LINE = id(3);
const ORDER_ID = id(4);
const ORDER_LINE = id(5);
const Q1 = id(6);
const Q2 = id(7);
const SUPPLIER1 = id(8);
const SUPPLIER2 = id(9);
const cement = { id: id(10), itemCode: 'ITM-00001', name: 'Cement OPC 53', unit: 'BAG' as const };
const steel = { id: id(11), itemCode: 'ITM-00002', name: 'TMT steel', unit: 'TONNE' as const };
const store = { id: id(12), code: 'HILL-SITE', name: 'Hill site store' };
const member = (memberId: string, permissions: PermissionKey[]) => {
  const base = workspaceWith(permissions);
  return { ...base, context: { ...base.context, memberId } };
};

const request: PurchaseRequestDetailDto = {
  id: REQUEST_ID,
  requestNumber: 'PR-00001',
  status: 'APPROVED',
  warehouse: store,
  project: { id: id(13), name: 'Project Hill' },
  neededBy: '2027-01-10',
  notes: null,
  estimatedAmount: '160000.00',
  lineCount: 2,
  requestedBy: { id: 'm2', name: 'Sara Store' },
  createdAt: '2026-12-28T05:00:00.000Z',
  decidedAt: '2026-12-28T06:00:00.000Z',
  rejectionReason: null,
  closedReason: null,
  version: 2,
  lines: [
    {
      id: CEMENT_LINE,
      lineNo: 1,
      item: cement,
      quantity: '100.000',
      estimatedRate: '400.0000',
      orderedQuantity: '40.000',
      receivedQuantity: '0.000',
    },
    {
      id: STEEL_LINE,
      lineNo: 2,
      item: steel,
      quantity: '2.000',
      estimatedRate: '60000.0000',
      orderedQuantity: '0.000',
      receivedQuantity: '0.000',
    },
  ],
  approval: null,
  orders: [],
};

const quotation = (
  qid: string,
  vendor: { id: string; name: string },
  number: string,
  lines: { requestLineId: string; rate: string; total: string }[],
): QuotationDto => ({
  id: qid,
  quotationNumber: number,
  requestId: REQUEST_ID,
  status: 'ACTIVE',
  vendor: { ...vendor, vendorCode: 'VEN-00001' },
  vendorReference: null,
  quotationDate: '2026-12-28',
  validUntil: null,
  deliveryDays: 3,
  notes: null,
  taxableValue: '0.00',
  gstAmount: '0.00',
  total: '1.00',
  lines: lines.map((l, i) => ({
    id: id(100 + i),
    requestLineId: l.requestLineId,
    item: l.requestLineId === CEMENT_LINE ? cement : steel,
    quantity: l.requestLineId === CEMENT_LINE ? '100.000' : '2.000',
    rate: l.rate,
    gstRate: l.requestLineId === CEMENT_LINE ? '28' : '18',
    taxableValue: '0.00',
    gstAmount: '0.00',
    total: l.total,
  })),
  createdBy: { id: 'm3', name: 'Bharat Buyer' },
  createdAt: '2026-12-28T07:00:00.000Z',
  version: 1,
});

const quotations = [
  quotation(Q1, { id: SUPPLIER1, name: 'Shree Cement Traders' }, 'QT-00001', [
    { requestLineId: CEMENT_LINE, rate: '410.0000', total: '52480.00' },
    { requestLineId: STEEL_LINE, rate: '58000.0000', total: '136880.00' },
  ]),
  quotation(Q2, { id: SUPPLIER2, name: 'Metro Building Supplies' }, 'QT-00002', [
    { requestLineId: CEMENT_LINE, rate: '395.0000', total: '50560.00' },
  ]),
];

const order: PurchaseOrderDetailDto = {
  id: ORDER_ID,
  poNumber: 'PO-00001',
  status: 'APPROVED',
  vendor: { id: SUPPLIER2, vendorCode: 'VEN-00002', name: 'Metro Building Supplies' },
  request: { id: REQUEST_ID, requestNumber: 'PR-00001' },
  quotation: { id: Q2, quotationNumber: 'QT-00002' },
  warehouse: store,
  project: { id: id(13), name: 'Project Hill' },
  orderDate: '2026-12-28',
  expectedDate: null,
  paymentTerms: '30 days',
  notes: null,
  taxableValue: '23700.00',
  gstAmount: '6636.00',
  total: '30336.00',
  issuedAt: null,
  createdBy: { id: 'm3', name: 'Bharat Buyer' },
  createdAt: '2026-12-28T08:00:00.000Z',
  decidedAt: '2026-12-28T09:00:00.000Z',
  rejectionReason: null,
  closedReason: null,
  version: 2,
  lines: [
    {
      id: ORDER_LINE,
      lineNo: 1,
      requestLineId: CEMENT_LINE,
      item: cement,
      quantity: '60.000',
      rate: '395.0000',
      gstRate: '28',
      taxableValue: '23700.00',
      gstAmount: '6636.00',
      total: '30336.00',
      receivedQuantity: '20.000',
      rejectedQuantity: '0.000',
      billedQuantity: '0.000',
    },
  ],
  approval: null,
  receipts: [],
  bills: null,
};

const BUYER = member('m3', [
  'procurement.request.view',
  'procurement.quotation.manage',
  'procurement.po.view',
  'procurement.po.create',
  'procurement.po.cancel',
]);
const STORE = member('m2', [
  'procurement.request.view',
  'procurement.request.create',
  'procurement.po.view',
  'procurement.grn.create',
]);

describe('procurement', () => {
  const fetchMock: FetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    fetchMock.mockImplementation((url, init) => {
      const path = new URL(url, 'http://buildora.test').pathname;
      const method = init?.method ?? 'GET';
      if (method === 'POST' && path.endsWith('/procurement/orders')) {
        return json({ data: { ...order, id: id(50), status: 'PENDING_APPROVAL' } }, 201);
      }
      if (method === 'POST' && path.endsWith('/receipts')) {
        return json({ data: order }, 201);
      }
      if (path.endsWith(`/procurement/requests/${REQUEST_ID}/quotations`)) {
        return json({ data: quotations });
      }
      if (path.endsWith(`/procurement/requests/${REQUEST_ID}`)) return json({ data: request });
      if (path.endsWith(`/procurement/orders/${ORDER_ID}`)) return json({ data: order });
      if (path.endsWith('/procurement/requests') || path.endsWith('/procurement/orders')) {
        return json({ data: [], meta: { hasMore: false, nextCursor: null } });
      }
      return apiError(404, 'NOT_FOUND');
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const postCalls = () => calls(fetchMock).filter((c) => c.method === 'POST');

  it('compares quotations per item and marks the lowest rate in words, accessibly', async () => {
    const { container } = renderWithProviders(<PurchaseRequestDetail requestId={REQUEST_ID} />, {
      workspace: BUYER,
    });
    const table = await screen.findByRole('table', { name: /compared by item/ });
    const cementRow = within(table).getByRole('row', { name: /Cement OPC 53/ });
    const cells = within(cementRow).getAllByRole('cell');
    expect(within(cells[0] as HTMLElement).queryByText('Lowest rate')).not.toBeInTheDocument();
    expect(within(cells[1] as HTMLElement).getByText('Lowest rate')).toBeInTheDocument();
    const steelRow = within(table).getByRole('row', { name: /TMT steel/ });
    expect(within(steelRow).getByText('Not quoted')).toBeInTheDocument();
    // Only one quote for steel: nothing to compare, so no "lowest" mark.
    expect(within(steelRow).queryByText('Lowest rate')).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('orders from a quotation with its supplier, rates and the quantity still to order', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PurchaseRequestDetail requestId={REQUEST_ID} />, { workspace: BUYER });
    await user.click(
      await screen.findByRole('button', { name: 'Order from Metro Building Supplies' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Order from Metro Building Supplies',
    });
    expect(within(dialog).getByLabelText(/Quantity/)).toHaveValue('60');
    expect(within(dialog).getByLabelText(/Rate/)).toHaveValue('395');
    await user.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => {
      expect(postCalls()).toEqual([
        expect.objectContaining({
          path: '/procurement/orders',
          body: expect.objectContaining({
            requestId: REQUEST_ID,
            quotationId: Q2,
            vendorId: SUPPLIER2,
            lines: [{ requestLineId: CEMENT_LINE, quantity: '60', rate: '395', gstRate: '28' }],
          }) as unknown,
        }),
      ]);
    });
  });

  it('offers ordering and quotations only to purchasing, never to the store', async () => {
    renderWithProviders(<PurchaseRequestDetail requestId={REQUEST_ID} />, { workspace: STORE });
    await screen.findByRole('table', { name: /compared by item/ });
    expect(screen.queryByRole('button', { name: /^Order/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Record quotation/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Close request/ })).not.toBeInTheDocument();
  });

  it('receives the outstanding quantity, with rejected goods recorded separately', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PurchaseOrderDetail orderId={ORDER_ID} />, { workspace: STORE });
    await user.click(await screen.findByRole('button', { name: /Receive goods/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Receive goods against PO-00001' });
    const accepted = within(dialog).getByLabelText(/Accepted/);
    expect(accepted).toHaveValue('40');
    await user.clear(accepted);
    await user.type(accepted, '35');
    await user.type(within(dialog).getByLabelText(/Rejected/), '5');
    await user.type(within(dialog).getByLabelText(/Delivery note/), 'CH-1001');
    await user.click(within(dialog).getByRole('button', { name: 'Record receipt' }));
    await waitFor(() => {
      expect(postCalls()).toEqual([
        expect.objectContaining({
          path: `/procurement/orders/${ORDER_ID}/receipts`,
          body: expect.objectContaining({
            deliveryNote: 'CH-1001',
            lines: [{ orderLineId: ORDER_LINE, quantity: '35', rejectedQuantity: '5' }],
          }) as unknown,
        }),
      ]);
    });
    // The store cannot cancel or mark the order as sent.
    expect(screen.queryByRole('button', { name: /Cancel order/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mark as sent/ })).not.toBeInTheDocument();
  });

  it('shows only the tabs the member may see, and explains when there is no access', async () => {
    const { unmount } = renderWithProviders(<ProcurementHome />, {
      workspace: member('m7', ['procurement.request.create']),
    });
    expect(await screen.findByRole('tab', { name: 'Purchase requests' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Purchase orders' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /New purchase request/ })).toBeInTheDocument();
    unmount();
    renderWithProviders(<ProcurementHome />, { workspace: member('m8', []) });
    expect(screen.getByText('No access to purchasing')).toBeInTheDocument();
  });

  it('works out quantities exactly', () => {
    expect(subtractQuantity('100.000', '40.000')).toBe('60');
    expect(subtractQuantity('2.5', '0.125')).toBe('2.375');
    expect(subtractQuantity('1', '3')).toBe('0');
    expect(remainingToOrder({ quantity: '0.300', orderedQuantity: '0.100' })).toBe('0.2');
    expect(quantityGreater('0.001', '0')).toBe(true);
    expect(compareDecimal('395.0000', '410')).toBe(-1);
    expect(compareDecimal('0.1', '0.1000')).toBe(0);
    expect(trimDecimal('388.0000')).toBe('388');
    expect(trimDecimal('12.5000')).toBe('12.5');
    expect(trimDecimal('100')).toBe('100');
    expect(trimDecimal('')).toBe('');
  });
});
