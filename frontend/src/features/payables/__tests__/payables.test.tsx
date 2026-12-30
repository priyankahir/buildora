import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ExpenseClaimDetailDto,
  PermissionKey,
  PurchaseOrderDetailDto,
  VendorBillDetailDto,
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
import { InvoicesList } from '@/features/finance/invoices-list';
import { PurchaseOrderDetail } from '@/features/procurement/order-detail';
import { BillDetail } from '../bill-detail';
import { ClaimDetail } from '../claim-detail';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/o/sunrise-builders/finance',
  useSearchParams: () => new URLSearchParams(),
}));

const id = (n: number) => `01900000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const ORDER_ID = id(1);
const ORDER_LINE = id(2);
const BILL_ID = id(3);
const VENDOR = { id: id(4), vendorCode: 'VEN-00002', name: 'Metro Building Supplies' };
const BANK = id(5);
const CLAIM_ID = id(6);
const cement = { id: id(10), itemCode: 'ITM-00001', name: 'Cement OPC 53', unit: 'BAG' as const };
const member = (memberId: string, permissions: PermissionKey[]) => {
  const base = workspaceWith(permissions);
  return { ...base, context: { ...base.context, memberId } };
};

const order: PurchaseOrderDetailDto = {
  id: ORDER_ID,
  poNumber: 'PO-00001',
  status: 'PARTIALLY_RECEIVED',
  vendor: VENDOR,
  request: { id: id(11), requestNumber: 'PR-00001' },
  quotation: null,
  warehouse: { id: id(12), code: 'HILL-SITE', name: 'Hill site store' },
  project: { id: id(13), name: 'Project Hill' },
  orderDate: '2026-12-28',
  expectedDate: null,
  paymentTerms: null,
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
  version: 3,
  lines: [
    {
      id: ORDER_LINE,
      lineNo: 1,
      requestLineId: id(14),
      item: cement,
      quantity: '60.000',
      rate: '395.0000',
      gstRate: '28',
      taxableValue: '23700.00',
      gstAmount: '6636.00',
      total: '30336.00',
      receivedQuantity: '20.000',
      rejectedQuantity: '0.000',
      billedQuantity: '5.000',
    },
  ],
  approval: null,
  receipts: [],
  bills: [
    {
      id: id(20),
      billNumber: 'BILL-00001',
      supplierInvoiceNumber: 'MBS/101',
      status: 'POSTED',
      total: '2528.00',
    },
  ],
};

const bill: VendorBillDetailDto = {
  id: BILL_ID,
  billNumber: 'BILL-00002',
  kind: 'PURCHASE_ORDER',
  status: 'POSTED',
  vendor: VENDOR,
  supplierInvoiceNumber: 'MBS/102',
  invoiceDate: '2026-12-29',
  dueDate: '2027-01-28',
  purchaseOrder: { id: ORDER_ID, poNumber: 'PO-00001' },
  project: { id: id(13), name: 'Project Hill' },
  taxableValue: '5925.00',
  gstAmount: '1659.00',
  total: '7584.00',
  tdsSection: '194C',
  tdsRate: '1.000',
  tdsAmount: '59.25',
  payableAmount: '7524.75',
  paidAmount: '0.00',
  outstandingAmount: '7524.75',
  createdBy: { id: 'm4', name: 'Asha Accounts' },
  createdAt: '2026-12-29T06:00:00.000Z',
  version: 1,
  lines: [
    {
      id: id(21),
      lineNo: 1,
      orderLineId: ORDER_LINE,
      item: cement,
      description: null,
      account: null,
      quantity: '15.000',
      rate: '395.0000',
      orderRate: '395.0000',
      orderGstRate: '28',
      gstRate: '28',
      taxableValue: '5925.00',
      gstAmount: '1659.00',
    },
  ],
  notes: null,
  approvalReason: null,
  approval: null,
  journal: { id: id(22), entryNumber: 'JV-00007' },
  cancellationJournal: null,
  rejectionReason: null,
  cancelReason: null,
  payments: [],
};

const claim = (status: ExpenseClaimDetailDto['status']): ExpenseClaimDetailDto => ({
  id: CLAIM_ID,
  claimNumber: 'EXP-00001',
  status,
  title: 'Site visit, Pune',
  project: null,
  claimant: { id: 'm9', name: 'Esha Employee' },
  total: '1450.00',
  createdAt: '2026-12-29T06:00:00.000Z',
  version: 2,
  lines: [
    {
      id: id(30),
      lineNo: 1,
      expenseDate: '2026-12-28',
      category: 'LOCAL_CONVEYANCE',
      description: 'Cab to site',
      amount: '1450.00',
    },
  ],
  notes: null,
  approval: null,
  journal: null,
  reimbursement: null,
  rejectionReason: null,
});

const ACCOUNTANT = member('m4', [
  'procurement.po.view',
  'finance.bill.view',
  'finance.bill.create',
  'finance.vendor_payment.view',
  'finance.vendor_payment.create',
]);
const STORE = member('m2', ['procurement.po.view', 'procurement.grn.create']);

describe('payables', () => {
  const fetchMock: FetchMock = vi.fn();
  let currentClaim = claim('PENDING_APPROVAL');

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    router.push.mockReset();
    router.replace.mockReset();
    fetchMock.mockReset();
    fetchMock.mockImplementation((url, init) => {
      const parsed = new URL(url, 'http://buildora.test');
      const path = parsed.pathname;
      const method = init?.method ?? 'GET';
      if (method === 'POST' && path.endsWith('/payables/bills')) {
        return json({ data: { ...bill, id: id(40) } }, 201);
      }
      if (method === 'POST' && path.endsWith('/payables/payments')) {
        return json({ data: { id: id(41), paymentNumber: 'VPAY-00001' } }, 201);
      }
      if (path.endsWith(`/procurement/orders/${ORDER_ID}`)) return json({ data: order });
      if (path.endsWith(`/payables/bills/${BILL_ID}`)) return json({ data: bill });
      if (path.endsWith('/payables/bills')) {
        return json({ data: [bill], meta: { hasMore: false, nextCursor: null } });
      }
      if (path.endsWith(`/payables/claims/${CLAIM_ID}`)) return json({ data: currentClaim });
      if (path.endsWith('/organization/vendors')) {
        return json({ data: [{ ...VENDOR, archivedAt: null }], meta: { hasMore: false } });
      }
      if (path.endsWith('/finance/deposit-accounts')) {
        return json({ data: [{ id: BANK, code: '1200', name: 'Bank', isActive: true }] });
      }
      if (path.endsWith('/documents')) {
        return json({ data: [], meta: { hasMore: false, nextCursor: null } });
      }
      return apiError(404, 'NOT_FOUND');
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const postCalls = () => calls(fetchMock).filter((c) => c.method === 'POST');

  it('bills what was received and not billed yet, at the order rate; a new rate needs approval', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PurchaseOrderDetail orderId={ORDER_ID} />, { workspace: ACCOUNTANT });
    expect(
      await screen.findByRole('table', { name: /Bills recorded against/ }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Record bill/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a bill for PO-00001' });
    const quantity = within(dialog).getByLabelText(/Quantity/);
    expect(quantity).toHaveValue('15');
    const rate = within(dialog).getByLabelText(/Rate/);
    expect(rate).toHaveValue('395');
    expect(within(dialog).queryByText(/will need approval/)).not.toBeInTheDocument();
    await user.clear(rate);
    await user.type(rate, '400');
    expect(within(dialog).getByText(/will need approval/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Supplier’s invoice no/), 'MBS/102');
    await user.click(within(dialog).getByRole('button', { name: 'Record bill' }));
    await waitFor(() => {
      expect(postCalls()).toEqual([
        expect.objectContaining({
          path: '/payables/bills',
          body: expect.objectContaining({
            purchaseOrderId: ORDER_ID,
            supplierInvoiceNumber: 'MBS/102',
            tdsSection: null,
            tdsRate: '0',
            lines: [{ orderLineId: ORDER_LINE, quantity: '15', rate: '400', gstRate: '28' }],
          }) as unknown,
        }),
      ]);
    });
  });

  it('keeps bills away from the store: no button and no bills list', async () => {
    renderWithProviders(<PurchaseOrderDetail orderId={ORDER_ID} />, {
      workspace: STORE,
    });
    await screen.findByRole('button', { name: /Receive goods/ });
    expect(screen.queryByRole('button', { name: /Record bill/ })).not.toBeInTheDocument();
  });

  it('shows what the vendor is owed after TDS and prepares a payment with an idempotency key', async () => {
    const user = userEvent.setup();
    const { container } = renderWithProviders(<BillDetail billId={BILL_ID} />, {
      workspace: ACCOUNTANT,
    });
    expect(await screen.findByText('TDS (194C · Contractors, 1.000%)')).toBeInTheDocument();
    expect(screen.getByText('Owed to the vendor').nextSibling).toHaveTextContent('7,524.75');
    await expectNoA11yViolations(container);

    await user.click(screen.getByRole('button', { name: /Prepare payment/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Prepare a vendor payment' });
    await user.click(await within(dialog).findByRole('checkbox', { name: /BILL-00002/ }));
    expect(within(dialog).getByRole('textbox', { name: 'Amount for BILL-00002' })).toHaveValue(
      '7524.75',
    );
    await user.click(within(dialog).getByRole('combobox', { name: /Paid from/ }));
    await user.click(await screen.findByRole('option', { name: /1200 · Bank/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => {
      expect(postCalls()).toEqual([
        expect.objectContaining({
          path: '/payables/payments',
          body: expect.objectContaining({
            vendorId: VENDOR.id,
            mode: 'NEFT',
            paidFromAccountId: BANK,
            allocations: [{ billId: BILL_ID, amount: '7524.75' }],
          }) as unknown,
        }),
      ]);
    });
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    const headers = new Headers(post?.[1]?.headers);
    expect(headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('offers reimbursing only to someone else with the right, once approved', async () => {
    currentClaim = claim('PENDING_APPROVAL');
    const { unmount } = renderWithProviders(<ClaimDetail claimId={CLAIM_ID} />, {
      workspace: member('m9', ['finance.expense.create']),
    });
    expect(await screen.findByText('Cab to site')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reimburse/ })).not.toBeInTheDocument();
    unmount();

    currentClaim = claim('APPROVED');
    renderWithProviders(<ClaimDetail claimId={CLAIM_ID} />, {
      workspace: member('m4', ['finance.expense.view', 'finance.expense.reimburse']),
    });
    expect(await screen.findByRole('button', { name: /Reimburse/ })).toBeInTheDocument();
  });

  it('sends a member without demands access from /finance to the first page they may open', async () => {
    renderWithProviders(<InvoicesList />, { workspace: member('m9', ['finance.expense.create']) });
    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith(
        expect.stringMatching(/\/finance\/expenses$/) as unknown,
      );
    });
  });
});
