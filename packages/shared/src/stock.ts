import * as yup from 'yup';
import type { ApprovalRequestDto } from './approvals.js';
import type { MemberRefDto } from './customers.js';
import { isoDate, optionalText } from './projects.js';
import { quantityString, unitCostString, uuidString } from './validation.js';

/**
 * Materials inventory (Phase 7.2): items, warehouses (central stores and site stores) and
 * a stock ledger. Every movement is a stock document with lines; posting it writes
 * append-only `stock_transactions` and updates `stock_balances` in the same database
 * transaction. Valuation: weighted average cost per warehouse.
 *
 * - Issue: from a warehouse to a project (site consumption).
 * - Return: back from a project into the warehouse it was issued from.
 * - Transfer: between two warehouses (out and in together).
 * - Adjustment: counted stock, damage, opening stock. Needs approval by someone other
 *   than the requester (`inventory.adjust.approve`) before it touches stock.
 * - Receipt: goods receipts from purchase orders (Phase 7.4).
 *
 * Quantities are NUMERIC(18,3), unit costs NUMERIC(18,4), values NUMERIC(18,2), all
 * carried as strings.
 */

// ─── Units of measure ───────────────────────────────────────────────────────────

export const STOCK_UNITS = [
  'NOS',
  'KG',
  'TONNE',
  'BAG',
  'CUM',
  'CFT',
  'SQM',
  'SQFT',
  'RMT',
  'LTR',
  'BOX',
  'SET',
  'BUNDLE',
  'ROLL',
  'TRIP',
] as const;
export type StockUnit = (typeof STOCK_UNITS)[number];

export const STOCK_UNIT_LABELS: Record<StockUnit, string> = {
  NOS: 'Numbers (nos)',
  KG: 'Kilograms (kg)',
  TONNE: 'Tonnes (MT)',
  BAG: 'Bags',
  CUM: 'Cubic metres (cum)',
  CFT: 'Cubic feet (cft)',
  SQM: 'Square metres (sqm)',
  SQFT: 'Square feet (sqft)',
  RMT: 'Running metres (rmt)',
  LTR: 'Litres',
  BOX: 'Boxes',
  SET: 'Sets',
  BUNDLE: 'Bundles',
  ROLL: 'Rolls',
  TRIP: 'Trips (truckloads)',
};

/** Short unit names for figures ("120 bags", "18.5 MT"). */
export const STOCK_UNIT_SHORT: Record<StockUnit, string> = {
  NOS: 'nos',
  KG: 'kg',
  TONNE: 'MT',
  BAG: 'bags',
  CUM: 'cum',
  CFT: 'cft',
  SQM: 'sqm',
  SQFT: 'sqft',
  RMT: 'rmt',
  LTR: 'L',
  BOX: 'boxes',
  SET: 'sets',
  BUNDLE: 'bundles',
  ROLL: 'rolls',
  TRIP: 'trips',
};

// ─── Documents ──────────────────────────────────────────────────────────────────

export const STOCK_DOCUMENT_TYPES = [
  'ISSUE',
  'RETURN',
  'TRANSFER',
  'ADJUSTMENT',
  'RECEIPT',
] as const;
export type StockDocumentType = (typeof STOCK_DOCUMENT_TYPES)[number];

export const STOCK_DOCUMENT_STATUSES = [
  'PENDING_APPROVAL',
  'POSTED',
  'REJECTED',
  'CANCELLED',
] as const;
export type StockDocumentStatus = (typeof STOCK_DOCUMENT_STATUSES)[number];

export const STOCK_TRANSACTION_TYPES = [
  'RECEIPT',
  'ISSUE',
  'RETURN',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUSTMENT',
] as const;
export type StockTransactionType = (typeof STOCK_TRANSACTION_TYPES)[number];

export const STOCK_LABELS = {
  documentType: {
    ISSUE: 'Issue to site',
    RETURN: 'Return from site',
    TRANSFER: 'Transfer',
    ADJUSTMENT: 'Adjustment',
    RECEIPT: 'Goods receipt',
  } satisfies Record<StockDocumentType, string>,
  documentStatus: {
    PENDING_APPROVAL: 'Waiting for approval',
    POSTED: 'Posted',
    REJECTED: 'Rejected',
    CANCELLED: 'Withdrawn',
  } satisfies Record<StockDocumentStatus, string>,
  transactionType: {
    RECEIPT: 'Receipt',
    ISSUE: 'Issued to site',
    RETURN: 'Returned from site',
    TRANSFER_OUT: 'Transferred out',
    TRANSFER_IN: 'Transferred in',
    ADJUSTMENT: 'Adjustment',
  } satisfies Record<StockTransactionType, string>,
} as const;

/** Document number prefixes (gapless per organization and type). */
export const STOCK_DOCUMENT_PREFIX: Record<StockDocumentType, string> = {
  ISSUE: 'ISS',
  RETURN: 'RET',
  TRANSFER: 'TRF',
  ADJUSTMENT: 'ADJ',
  RECEIPT: 'GRN',
};

/** Most lines on one stock document. */
export const MAX_STOCK_LINES = 50;

// ─── Schemas ────────────────────────────────────────────────────────────────────

const version = yup.number().integer().min(1).required();

const positiveQuantity = () =>
  quantityString()
    .required('Enter a quantity')
    .test('positive', 'Must be more than 0', (v) => v === undefined || Number(v) > 0);

export const inventoryItemInputSchema = yup.object({
  name: yup
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(150)
    .required('Name is required'),
  category: optionalText(100),
  unit: yup.string().oneOf(STOCK_UNITS, 'Choose a unit').required('Choose a unit'),
  /** Warn when the total stock across warehouses falls to this level or below. */
  reorderLevel: quantityString()
    .transform((v: unknown) => (v === '' ? null : v))
    .nullable()
    .default(null),
  description: optionalText(500),
});
export type InventoryItemInput = yup.InferType<typeof inventoryItemInputSchema>;

export const inventoryItemUpdateSchema = inventoryItemInputSchema.shape({ version });
export type InventoryItemUpdateInput = yup.InferType<typeof inventoryItemUpdateSchema>;

export const inventoryItemListQuerySchema = yup.object({
  /** Name, item code or category. */
  q: yup.string().trim().max(100).optional(),
  /** Only items whose total stock is at or below their reorder level. */
  lowStock: yup.boolean().default(false),
  includeArchived: yup.boolean().default(false),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type InventoryItemListQuery = yup.InferType<typeof inventoryItemListQuerySchema>;

export const warehouseInputSchema = yup.object({
  code: yup
    .string()
    .trim()
    .uppercase()
    .matches(/^[A-Z0-9][A-Z0-9-]{0,19}$/, 'Use up to 20 letters, digits or dashes')
    .required('Code is required'),
  name: yup
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(100)
    .required('Name is required'),
  /** A site store belongs to a project; a central store has none. */
  projectId: uuidString()
    .transform((v: unknown) => (v === '' ? null : v))
    .nullable()
    .default(null),
  address: optionalText(300),
});
export type WarehouseInput = yup.InferType<typeof warehouseInputSchema>;

export const warehouseUpdateSchema = warehouseInputSchema.shape({ version });
export type WarehouseUpdateInput = yup.InferType<typeof warehouseUpdateSchema>;

const lineSchema = yup.object({
  itemId: uuidString().required('Choose an item'),
  quantity: positiveQuantity(),
});

const lines = <T extends yup.AnyObject>(schema: yup.ObjectSchema<T>) =>
  yup
    .array(schema.required())
    .min(1, 'Add at least one item')
    .max(MAX_STOCK_LINES, `Use at most ${MAX_STOCK_LINES} lines`)
    .test('unique-items', 'Each item may appear only once', (rows) => {
      const ids = (rows ?? []).map((r) => (r as { itemId?: string }).itemId);
      return new Set(ids).size === ids.length;
    })
    .required();

const docDate = () => isoDate().required('Enter the date');

/** Material sent from a store to a project's site. Posted at once. */
export const stockIssueSchema = yup.object({
  warehouseId: uuidString().required('Choose a warehouse'),
  projectId: uuidString().required('Choose a project'),
  documentDate: docDate(),
  notes: optionalText(500),
  lines: lines(lineSchema),
});
export type StockIssueInput = yup.InferType<typeof stockIssueSchema>;

/** Unused material coming back from a project's site into the store it was issued from. */
export const stockReturnSchema = stockIssueSchema;
export type StockReturnInput = StockIssueInput;

export const stockTransferSchema = yup.object({
  warehouseId: uuidString().required('Choose the warehouse it leaves'),
  toWarehouseId: uuidString()
    .required('Choose the warehouse it goes to')
    .test(
      'different',
      'Choose a different warehouse',
      (v, ctx) => v !== (ctx.parent as { warehouseId?: string }).warehouseId,
    ),
  documentDate: docDate(),
  notes: optionalText(500),
  lines: lines(lineSchema),
});
export type StockTransferInput = yup.InferType<typeof stockTransferSchema>;

export const ADJUSTMENT_REASONS = ['OPENING_STOCK', 'PHYSICAL_COUNT', 'DAMAGE', 'OTHER'] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];

export const ADJUSTMENT_REASON_LABELS: Record<AdjustmentReason, string> = {
  OPENING_STOCK: 'Opening stock',
  PHYSICAL_COUNT: 'Physical count difference',
  DAMAGE: 'Damaged, expired or lost',
  OTHER: 'Other',
};

/**
 * Add or remove stock in one warehouse. `direction` IN needs a unit cost (what the
 * material is worth); OUT is valued at the current average cost. Waits for approval.
 */
export const stockAdjustmentSchema = yup.object({
  warehouseId: uuidString().required('Choose a warehouse'),
  reason: yup.string().oneOf(ADJUSTMENT_REASONS).required('Choose a reason'),
  documentDate: docDate(),
  notes: optionalText(500).when('reason', {
    is: 'OTHER',
    then: (s) => s.required('Explain the adjustment'),
  }),
  lines: lines(
    lineSchema.shape({
      direction: yup
        .string()
        .oneOf(['IN', 'OUT'] as const)
        .required(),
      unitCost: unitCostString()
        .transform((v: unknown) => (v === '' ? null : v))
        .nullable()
        .default(null)
        .when('direction', {
          is: 'IN',
          then: (s) => s.required('Enter the rate for stock coming in'),
          otherwise: (s) => s.strip(),
        }),
    }),
  ),
});
export type StockAdjustmentInput = yup.InferType<typeof stockAdjustmentSchema>;

export const stockCancelSchema = yup.object({ version });
export type StockCancelInput = yup.InferType<typeof stockCancelSchema>;

export const stockDocumentListQuerySchema = yup.object({
  type: yup.string().oneOf(STOCK_DOCUMENT_TYPES).optional(),
  status: yup.string().oneOf(STOCK_DOCUMENT_STATUSES).optional(),
  warehouseId: uuidString().optional(),
  projectId: uuidString().optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type StockDocumentListQuery = yup.InferType<typeof stockDocumentListQuerySchema>;

export const stockBalanceQuerySchema = yup.object({
  warehouseId: uuidString().optional(),
  /** Item name, code or category. */
  q: yup.string().trim().max(100).optional(),
  /** Include rows whose quantity is zero. */
  includeEmpty: yup.boolean().default(false),
});
export type StockBalanceQuery = yup.InferType<typeof stockBalanceQuerySchema>;

export const stockLedgerQuerySchema = yup.object({
  itemId: uuidString().required(),
  warehouseId: uuidString().optional(),
  pageSize: yup.number().integer().min(1).max(100).default(50),
  cursor: uuidString().optional(),
});
export type StockLedgerQuery = yup.InferType<typeof stockLedgerQuerySchema>;

export const projectConsumptionQuerySchema = yup.object({
  projectId: uuidString().required(),
});
export type ProjectConsumptionQuery = yup.InferType<typeof projectConsumptionQuerySchema>;

// ─── DTOs ───────────────────────────────────────────────────────────────────────

export interface InventoryItemDto {
  id: string;
  itemCode: string;
  name: string;
  category: string | null;
  unit: StockUnit;
  reorderLevel: string | null;
  description: string | null;
  /** Total quantity across all warehouses. */
  totalQuantity: string;
  /** Total stock value across all warehouses. */
  totalValue: string;
  /** Total quantity is at or below the reorder level. */
  lowStock: boolean;
  archivedAt: string | null;
  createdBy: MemberRefDto;
  version: number;
  createdAt: string;
}

export interface WarehouseDto {
  id: string;
  code: string;
  name: string;
  project: { id: string; name: string } | null;
  address: string | null;
  /** Value of everything stored here. */
  stockValue: string;
  archivedAt: string | null;
  version: number;
  createdAt: string;
}

export interface StockBalanceDto {
  warehouse: { id: string; code: string; name: string };
  item: { id: string; itemCode: string; name: string; unit: StockUnit; category: string | null };
  quantity: string;
  value: string;
  /** value / quantity, 4 decimals; null when the quantity is zero. */
  averageCost: string | null;
}

export interface StockDocumentLineDto {
  id: string;
  lineNo: number;
  item: { id: string; itemCode: string; name: string; unit: StockUnit };
  /** Positive; adjustments say IN or OUT in `direction`. */
  quantity: string;
  direction: 'IN' | 'OUT';
  /** Rate entered (adjustments IN) or the average cost used when posted. */
  unitCost: string | null;
  /** Value moved, once posted. */
  value: string | null;
  /** Goods receipts: quantity refused at the gate (not added to stock), else null. */
  rejectedQuantity: string | null;
}

export interface StockDocumentDto {
  id: string;
  documentNumber: string;
  type: StockDocumentType;
  status: StockDocumentStatus;
  documentDate: string;
  warehouse: { id: string; code: string; name: string };
  toWarehouse: { id: string; code: string; name: string } | null;
  project: { id: string; name: string } | null;
  reason: AdjustmentReason | null;
  notes: string | null;
  /** Sum of the line values once posted (adjustments: in minus out). */
  totalValue: string | null;
  lineCount: number;
  requestedBy: MemberRefDto;
  createdAt: string;
  decidedBy: MemberRefDto | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  /** Goods receipts: the purchase order received against. */
  purchaseOrder: { id: string; poNumber: string; vendor: { id: string; name: string } } | null;
  /** Goods receipts: the supplier's delivery note / challan number. */
  deliveryNote: string | null;
  postedAt: string | null;
  version: number;
}

export interface StockDocumentDetailDto extends StockDocumentDto {
  lines: StockDocumentLineDto[];
  /** Adjustments: the latest approval request (approvals engine), else null. */
  approval: ApprovalRequestDto | null;
}

export interface StockLedgerEntryDto {
  id: string;
  type: StockTransactionType;
  warehouse: { id: string; code: string; name: string };
  document: { id: string; documentNumber: string; type: StockDocumentType };
  project: { id: string; name: string } | null;
  /** Signed: positive in, negative out. */
  quantity: string;
  unitCost: string;
  value: string;
  /** Warehouse balance after this entry. */
  balanceAfter: string;
  createdAt: string;
}

export interface ProjectConsumptionDto {
  item: { id: string; itemCode: string; name: string; unit: StockUnit };
  issuedQuantity: string;
  returnedQuantity: string;
  /** Issued minus returned. */
  netQuantity: string;
  netValue: string;
}
