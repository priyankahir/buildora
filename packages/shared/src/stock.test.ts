import { describe, expect, it } from 'vitest';
import {
  inventoryItemInputSchema,
  stockAdjustmentSchema,
  stockIssueSchema,
  stockTransferSchema,
  warehouseInputSchema,
} from './stock.js';

const W1 = '01900000-0000-7000-8000-000000000001';
const W2 = '01900000-0000-7000-8000-000000000002';
const I1 = '01900000-0000-7000-8000-000000000011';
const I2 = '01900000-0000-7000-8000-000000000012';
const P1 = '01900000-0000-7000-8000-000000000021';

const errors = async (p: Promise<unknown>) => {
  try {
    await p;
    return [];
  } catch (e) {
    return (e as { errors: string[] }).errors;
  }
};

describe('stock schemas', () => {
  it('upper-cases warehouse codes and allows letters, digits and dashes only', async () => {
    expect((await warehouseInputSchema.validate({ code: ' sky-site ', name: 'Site' })).code).toBe(
      'SKY-SITE',
    );
    expect(await errors(warehouseInputSchema.validate({ code: 'A B', name: 'Site' }))).toEqual([
      'Use up to 20 letters, digits or dashes',
    ]);
  });

  it('items need a known unit; quantities keep at most 3 decimals', async () => {
    expect(
      await errors(inventoryItemInputSchema.validate({ name: 'Cement', unit: 'GALLON' })),
    ).toEqual(['Choose a unit']);
    const ok = await inventoryItemInputSchema.validate({
      name: 'Cement',
      unit: 'BAG',
      reorderLevel: '',
    });
    expect(ok.reorderLevel).toBeNull();
    expect(
      await errors(
        inventoryItemInputSchema.validate({ name: 'Cement', unit: 'BAG', reorderLevel: '1.2345' }),
      ),
    ).toHaveLength(1);
  });

  it('issues need positive quantities and each item once', async () => {
    const base = { warehouseId: W1, projectId: P1, documentDate: '2026-12-30' };
    expect(
      await errors(stockIssueSchema.validate({ ...base, lines: [{ itemId: I1, quantity: '0' }] })),
    ).toEqual(['Must be more than 0']);
    expect(
      await errors(
        stockIssueSchema.validate({
          ...base,
          lines: [
            { itemId: I1, quantity: '1' },
            { itemId: I1, quantity: '2' },
          ],
        }),
      ),
    ).toEqual(['Each item may appear only once']);
    expect(await errors(stockIssueSchema.validate({ ...base, lines: [] }))).toEqual([
      'Add at least one item',
    ]);
  });

  it('a transfer goes to a different warehouse', async () => {
    expect(
      await errors(
        stockTransferSchema.validate({
          warehouseId: W1,
          toWarehouseId: W1,
          documentDate: '2026-12-30',
          lines: [{ itemId: I1, quantity: '1' }],
        }),
      ),
    ).toEqual(['Choose a different warehouse']);
  });

  it('adjustments: a rate for stock coming in, none kept for stock going out', async () => {
    const base = { warehouseId: W2, reason: 'PHYSICAL_COUNT', documentDate: '2026-12-30' };
    expect(
      await errors(
        stockAdjustmentSchema.validate({
          ...base,
          lines: [{ itemId: I1, quantity: '5', direction: 'IN' }],
        }),
      ),
    ).toEqual(['Enter the rate for stock coming in']);
    const out = await stockAdjustmentSchema.validate({
      ...base,
      lines: [{ itemId: I2, quantity: '5', direction: 'OUT', unitCost: '99' }],
    });
    expect(out.lines[0]).toEqual({ itemId: I2, quantity: '5', direction: 'OUT' });
    expect(
      await errors(
        stockAdjustmentSchema.validate({
          ...base,
          reason: 'OTHER',
          lines: [{ itemId: I2, quantity: '5', direction: 'OUT' }],
        }),
      ),
    ).toEqual(['Explain the adjustment']);
  });
});
