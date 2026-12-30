import { describe, expect, it } from 'vitest';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_ACCOUNT,
  directBillInputSchema,
  expenseClaimInputSchema,
  purchaseBillInputSchema,
  reimbursementInputSchema,
  vendorPaymentInputSchema,
} from './payables.js';
import { SYSTEM_ACCOUNTS } from './finance.js';

const A = '01900000-0000-7000-8000-0000000000a1';
const B = '01900000-0000-7000-8000-0000000000a2';
const PO = '01900000-0000-7000-8000-0000000000a3';

const errorsOf = (schema: { validateSync: (v: unknown, o: object) => unknown }, value: object) => {
  try {
    schema.validateSync(value, { abortEarly: false });
    return [];
  } catch (e) {
    return (e as { inner: { path: string }[] }).inner.map((x) => x.path);
  }
};

const purchaseBill = {
  purchaseOrderId: PO,
  supplierInvoiceNumber: 'MBS/101',
  invoiceDate: '2026-12-29',
  lines: [{ orderLineId: A, quantity: '15', rate: '395', gstRate: '28' }],
};

describe('payables schemas', () => {
  it('a purchase bill: no TDS by default; one line per order line', () => {
    const parsed = purchaseBillInputSchema.validateSync(purchaseBill);
    expect(parsed).toMatchObject({ tdsSection: null, tdsRate: '0', dueDate: null });
    expect(
      purchaseBillInputSchema.isValidSync({
        ...purchaseBill,
        lines: [
          { orderLineId: A, quantity: '1', rate: '1', gstRate: '28' },
          { orderLineId: A, quantity: '2', rate: '1', gstRate: '28' },
        ],
      }),
    ).toBe(false);
    expect(errorsOf(purchaseBillInputSchema, { ...purchaseBill, lines: [] })).toContain('lines');
  });

  it('TDS needs both a section and a rate, at most 30%', () => {
    expect(errorsOf(purchaseBillInputSchema, { ...purchaseBill, tdsSection: '194C' })).toEqual([
      'tdsRate',
    ]);
    expect(errorsOf(purchaseBillInputSchema, { ...purchaseBill, tdsRate: '1' })).toEqual([
      'tdsSection',
    ]);
    expect(
      purchaseBillInputSchema.isValidSync({ ...purchaseBill, tdsSection: '194C', tdsRate: '1' }),
    ).toBe(true);
    expect(
      purchaseBillInputSchema.isValidSync({ ...purchaseBill, tdsSection: '194C', tdsRate: '31' }),
    ).toBe(false);
    expect(
      purchaseBillInputSchema.isValidSync({ ...purchaseBill, tdsSection: '195', tdsRate: '1' }),
    ).toBe(false);
  });

  it('the due date cannot be before the invoice date', () => {
    expect(errorsOf(purchaseBillInputSchema, { ...purchaseBill, dueDate: '2026-12-01' })).toEqual([
      'dueDate',
    ]);
  });

  it('a direct bill needs a vendor and an expense account and amount per line', () => {
    const ok = {
      vendorId: B,
      supplierInvoiceNumber: 'RENT-12',
      invoiceDate: '2026-12-01',
      lines: [{ description: 'Site office rent', accountId: A, amount: '25000', gstRate: '18' }],
    };
    expect(directBillInputSchema.isValidSync(ok)).toBe(true);
    expect(
      errorsOf(directBillInputSchema, {
        ...ok,
        lines: [{ description: 'x', accountId: '', amount: '0', gstRate: '7' }],
      }),
    ).toEqual(
      expect.arrayContaining([
        'lines[0].description',
        'lines[0].accountId',
        'lines[0].amount',
        'lines[0].gstRate',
      ]),
    );
  });

  it('a vendor payment pays each bill at most once, with positive amounts', () => {
    const ok = {
      vendorId: B,
      mode: 'NEFT',
      paidFromAccountId: A,
      allocations: [{ billId: PO, amount: '7524.75' }],
    };
    expect(vendorPaymentInputSchema.isValidSync(ok)).toBe(true);
    expect(vendorPaymentInputSchema.isValidSync({ ...ok, allocations: [] })).toBe(false);
    expect(
      vendorPaymentInputSchema.isValidSync({
        ...ok,
        allocations: [
          { billId: PO, amount: '1' },
          { billId: PO, amount: '2' },
        ],
      }),
    ).toBe(false);
    expect(
      vendorPaymentInputSchema.isValidSync({ ...ok, allocations: [{ billId: PO, amount: '0' }] }),
    ).toBe(false);
  });

  it('expense claims and reimbursements', () => {
    const ok = {
      title: 'Site visit, Pune',
      lines: [
        { expenseDate: '2026-12-28', category: 'TRAVEL', description: 'Train', amount: '900' },
      ],
    };
    expect(expenseClaimInputSchema.isValidSync(ok)).toBe(true);
    expect(expenseClaimInputSchema.isValidSync({ ...ok, title: 'x' })).toBe(false);
    expect(
      expenseClaimInputSchema.isValidSync({
        ...ok,
        lines: [{ ...ok.lines[0], category: 'PARTY' }],
      }),
    ).toBe(false);
    expect(
      reimbursementInputSchema.isValidSync({
        paidFromAccountId: A,
        mode: 'IMPS',
        paymentDate: '2026-12-30',
        version: 1,
      }),
    ).toBe(true);
  });

  it('every expense category books to a system expense account', () => {
    for (const c of EXPENSE_CATEGORIES) {
      const key = EXPENSE_CATEGORY_ACCOUNT[c];
      expect(SYSTEM_ACCOUNTS[key].type).toBe('EXPENSE');
    }
  });
});
