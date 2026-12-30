import { describe, expect, it } from 'vitest';
import {
  goodsReceiptInputSchema,
  MAX_PROCUREMENT_LINES,
  purchaseOrderInputSchema,
  purchaseRequestInputSchema,
  quotationInputSchema,
} from './procurement.js';

const A = '01900000-0000-7000-8000-0000000000a1';
const B = '01900000-0000-7000-8000-0000000000a2';
const W = '01900000-0000-7000-8000-0000000000a3';

describe('procurement schemas', () => {
  it('a request needs a store and at most one line per item', () => {
    const ok = { warehouseId: W, lines: [{ itemId: A, quantity: '10' }] };
    expect(purchaseRequestInputSchema.isValidSync(ok)).toBe(true);
    expect(
      purchaseRequestInputSchema.isValidSync({
        ...ok,
        lines: [
          { itemId: A, quantity: '1' },
          { itemId: A, quantity: '2' },
        ],
      }),
    ).toBe(false);
    expect(purchaseRequestInputSchema.isValidSync({ ...ok, lines: [] })).toBe(false);
    expect(
      purchaseRequestInputSchema.isValidSync({
        ...ok,
        lines: Array.from({ length: MAX_PROCUREMENT_LINES + 1 }, (_, i) => ({
          itemId: `01900000-0000-7000-8000-${i.toString(16).padStart(12, '0')}`,
          quantity: '1',
        })),
      }),
    ).toBe(false);
    expect(
      purchaseRequestInputSchema.isValidSync({ ...ok, lines: [{ itemId: A, quantity: '0' }] }),
    ).toBe(false);
  });

  it('GST is one of the slabs 0, 5, 12, 18 or 28', () => {
    const quote = (gstRate: string) => ({
      vendorId: A,
      quotationDate: '2026-12-28',
      lines: [{ requestLineId: B, rate: '410', gstRate }],
    });
    for (const rate of ['0', '5', '12', '18', '28']) {
      expect(quotationInputSchema.isValidSync(quote(rate))).toBe(true);
    }
    expect(quotationInputSchema.isValidSync(quote('15'))).toBe(false);
    expect(
      purchaseOrderInputSchema.isValidSync({
        requestId: A,
        vendorId: B,
        lines: [{ requestLineId: B, quantity: '1', rate: '1', gstRate: '3' }],
      }),
    ).toBe(false);
  });

  it('a receipt line accepts or rejects something, never nothing', () => {
    const receipt = (line: object) => ({
      documentDate: '2026-12-28',
      lines: [{ orderLineId: A, ...line }],
    });
    expect(goodsReceiptInputSchema.isValidSync(receipt({ quantity: '5' }))).toBe(true);
    expect(
      goodsReceiptInputSchema.isValidSync(receipt({ quantity: '0', rejectedQuantity: '2' })),
    ).toBe(true);
    expect(goodsReceiptInputSchema.isValidSync(receipt({ quantity: '0' }))).toBe(false);
    expect(goodsReceiptInputSchema.isValidSync(receipt({ quantity: '-1' }))).toBe(false);
  });
});
