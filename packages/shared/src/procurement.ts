import * as yup from 'yup';
import type { ApprovalRequestDto } from './approvals.js';
import type { MemberRefDto } from './customers.js';
import type { BillStatus } from './payables.js';
import { isoDate, optionalText } from './projects.js';
import type { StockUnit } from './stock.js';
import { quantityString, unitCostString, uuidString } from './validation.js';

/**
 * Purchasing (Phase 7.4): purchase request → vendor quotations (compared) → purchase
 * order → goods receipt.
 *
 * - A purchase request asks for items for a store (and usually a project). It goes
 *   through the approvals engine (`PURCHASE_REQUEST`, valued at the estimated rates).
 * - Quotations record what suppliers quoted for an approved request, line by line, so
 *   they can be compared item by item before choosing.
 * - A purchase order is raised from an approved request, from a quotation or directly.
 *   It goes through the approvals engine (`PURCHASE_ORDER`, valued at the total with GST).
 * - Goods receipts add stock to the order's store at the order's rate (excluding GST) and
 *   are stock documents of type RECEIPT (GRN-00001). Accounting entries come in 7.5.
 *
 * Quantities NUMERIC(18,3), rates NUMERIC(18,4), money NUMERIC(18,2): all strings.
 */

export const GST_RATES = ['0', '5', '12', '18', '28'] as const;
export type GstRate = (typeof GST_RATES)[number];

export const PURCHASE_REQUEST_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'CLOSED',
] as const;
export type PurchaseRequestStatus = (typeof PURCHASE_REQUEST_STATUSES)[number];

export const QUOTATION_STATUSES = ['ACTIVE', 'ORDERED', 'CANCELLED'] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

export const PURCHASE_ORDER_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'REJECTED',
  'CANCELLED',
  'CLOSED',
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

/** Orders whose quantities count as ordered (CLOSED counts only what was received). */
export const OPEN_ORDER_STATUSES: readonly PurchaseOrderStatus[] = [
  'PENDING_APPROVAL',
  'APPROVED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
];

export const PROCUREMENT_LABELS = {
  requestStatus: {
    PENDING_APPROVAL: 'Waiting for approval',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
    CANCELLED: 'Withdrawn',
    CLOSED: 'Closed',
  } satisfies Record<PurchaseRequestStatus, string>,
  quotationStatus: {
    ACTIVE: 'Received',
    ORDERED: 'Ordered',
    CANCELLED: 'Cancelled',
  } satisfies Record<QuotationStatus, string>,
  orderStatus: {
    PENDING_APPROVAL: 'Waiting for approval',
    APPROVED: 'Approved',
    PARTIALLY_RECEIVED: 'Partly received',
    RECEIVED: 'Received',
    REJECTED: 'Rejected',
    CANCELLED: 'Cancelled',
    CLOSED: 'Closed',
  } satisfies Record<PurchaseOrderStatus, string>,
} as const;

export const MAX_PROCUREMENT_LINES = 50;

// ─── Schemas ────────────────────────────────────────────────────────────────────

const version = yup.number().integer().min(1).required();

const positiveQuantity = () =>
  quantityString()
    .required('Enter a quantity')
    .test('positive', 'Must be more than 0', (v) => v === undefined || Number(v) > 0);

const optionalQuantity = () =>
  quantityString()
    .transform((v: unknown) => (v === '' || v === undefined ? null : v))
    .nullable()
    .default(null);

const rate = () =>
  unitCostString()
    .required('Enter a rate')
    .test('positive', 'Must be more than 0', (v) => v === undefined || Number(v) > 0);

const gstRate = () =>
  yup.string().oneOf(GST_RATES, 'Choose a GST rate').required('Choose a GST rate');

const optionalId = () =>
  uuidString()
    .transform((v: unknown) => (v === '' ? null : v))
    .nullable()
    .default(null);

const linesOf = <T extends yup.AnyObject>(schema: yup.ObjectSchema<T>, key: string) =>
  yup
    .array(schema.required())
    .min(1, 'Add at least one item')
    .max(MAX_PROCUREMENT_LINES, `Use at most ${MAX_PROCUREMENT_LINES} lines`)
    .test('unique', 'Each item may appear only once', (rows) => {
      const ids = (rows ?? []).map((r) => (r as Record<string, unknown>)[key]);
      return new Set(ids).size === ids.length;
    })
    .required();

export const purchaseRequestInputSchema = yup.object({
  /** Store the goods should be delivered to. */
  warehouseId: uuidString().required('Choose a store'),
  /** Project the goods are for; null = general stock. A site store's project is used. */
  projectId: optionalId(),
  neededBy: isoDate()
    .transform((v: unknown) => (v === '' ? null : v))
    .nullable()
    .default(null),
  notes: optionalText(500),
  lines: linesOf(
    yup.object({
      itemId: uuidString().required('Choose an item'),
      quantity: positiveQuantity(),
      /** Expected rate per unit (excluding GST); chooses the approval rule. */
      estimatedRate: unitCostString()
        .transform((v: unknown) => (v === '' || v === undefined ? null : v))
        .nullable()
        .default(null),
    }),
    'itemId',
  ),
});
export type PurchaseRequestInput = yup.InferType<typeof purchaseRequestInputSchema>;

export const purchaseListQuerySchema = yup.object({
  status: yup.string().optional(),
  q: yup.string().trim().max(100).optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type PurchaseListQuery = yup.InferType<typeof purchaseListQuerySchema>;

/** Close a request (no more orders) or cancel / close an order, with a reason. */
export const procurementReasonSchema = yup.object({
  reason: yup.string().trim().min(3, 'Give a reason').max(300).required('Give a reason'),
  version,
});
export type ProcurementReasonInput = yup.InferType<typeof procurementReasonSchema>;

export const procurementVersionSchema = yup.object({ version });
export type ProcurementVersionInput = yup.InferType<typeof procurementVersionSchema>;

export const quotationInputSchema = yup.object({
  vendorId: uuidString().required('Choose a supplier'),
  /** The supplier's own quotation number. */
  vendorReference: optionalText(50),
  quotationDate: isoDate().required('Enter the date'),
  validUntil: isoDate()
    .transform((v: unknown) => (v === '' ? null : v))
    .nullable()
    .default(null),
  deliveryDays: yup
    .number()
    .transform((v: unknown, orig: unknown) => (orig === '' ? null : v))
    .integer('Use whole days')
    .min(0)
    .max(365)
    .nullable()
    .default(null),
  notes: optionalText(500),
  /** Only the items the supplier quoted for; quantity defaults to the requested one. */
  lines: linesOf(
    yup.object({
      requestLineId: uuidString().required(),
      rate: rate(),
      gstRate: gstRate(),
    }),
    'requestLineId',
  ),
});
export type QuotationInput = yup.InferType<typeof quotationInputSchema>;

export const purchaseOrderInputSchema = yup.object({
  requestId: uuidString().required('Choose a purchase request'),
  /** The quotation it was chosen from; null = ordered without quotations. */
  quotationId: optionalId(),
  vendorId: uuidString().required('Choose a supplier'),
  expectedDate: isoDate()
    .transform((v: unknown) => (v === '' ? null : v))
    .nullable()
    .default(null),
  paymentTerms: optionalText(200),
  notes: optionalText(500),
  lines: linesOf(
    yup.object({
      requestLineId: uuidString().required(),
      quantity: positiveQuantity(),
      rate: rate(),
      gstRate: gstRate(),
    }),
    'requestLineId',
  ),
});
export type PurchaseOrderInput = yup.InferType<typeof purchaseOrderInputSchema>;

export const goodsReceiptInputSchema = yup.object({
  documentDate: isoDate().required('Enter the date'),
  /** Supplier's delivery challan / invoice number. */
  deliveryNote: optionalText(50),
  notes: optionalText(500),
  lines: linesOf(
    yup
      .object({
        orderLineId: uuidString().required(),
        /** Accepted into stock. */
        quantity: quantityString()
          .required('Enter a quantity')
          .test('not-negative', 'Must be 0 or more', (v) => v === undefined || Number(v) >= 0),
        /** Turned away (damaged, wrong grade); not stocked, still owed by the supplier. */
        rejectedQuantity: optionalQuantity(),
      })
      .test('something', 'Enter an accepted or rejected quantity', (row) => {
        const r = row as { quantity?: string; rejectedQuantity?: string | null };
        return Number(r.quantity ?? 0) > 0 || Number(r.rejectedQuantity ?? 0) > 0;
      }),
    'orderLineId',
  ),
});
export type GoodsReceiptInput = yup.InferType<typeof goodsReceiptInputSchema>;

// ─── DTOs ───────────────────────────────────────────────────────────────────────

export interface ProcurementItemRef {
  id: string;
  itemCode: string;
  name: string;
  unit: StockUnit;
}

export interface PurchaseRequestLineDto {
  id: string;
  lineNo: number;
  item: ProcurementItemRef;
  quantity: string;
  estimatedRate: string | null;
  /** On orders that are open, received or (for closed orders) what was received. */
  orderedQuantity: string;
  receivedQuantity: string;
}

export interface PurchaseRequestDto {
  id: string;
  requestNumber: string;
  status: PurchaseRequestStatus;
  warehouse: { id: string; code: string; name: string };
  project: { id: string; name: string } | null;
  neededBy: string | null;
  notes: string | null;
  estimatedAmount: string;
  lineCount: number;
  requestedBy: MemberRefDto;
  createdAt: string;
  decidedAt: string | null;
  rejectionReason: string | null;
  closedReason: string | null;
  version: number;
}

export interface PurchaseRequestDetailDto extends PurchaseRequestDto {
  lines: PurchaseRequestLineDto[];
  approval: ApprovalRequestDto | null;
  orders: {
    id: string;
    poNumber: string;
    status: PurchaseOrderStatus;
    vendorName: string;
    total: string;
  }[];
}

export interface QuotationLineDto {
  id: string;
  requestLineId: string;
  item: ProcurementItemRef;
  quantity: string;
  rate: string;
  gstRate: GstRate;
  taxableValue: string;
  gstAmount: string;
  total: string;
}

export interface QuotationDto {
  id: string;
  quotationNumber: string;
  requestId: string;
  status: QuotationStatus;
  vendor: { id: string; vendorCode: string; name: string };
  vendorReference: string | null;
  quotationDate: string;
  validUntil: string | null;
  deliveryDays: number | null;
  notes: string | null;
  taxableValue: string;
  gstAmount: string;
  total: string;
  lines: QuotationLineDto[];
  createdBy: MemberRefDto;
  createdAt: string;
  version: number;
}

export interface PurchaseOrderLineDto {
  id: string;
  lineNo: number;
  requestLineId: string;
  item: ProcurementItemRef;
  quantity: string;
  rate: string;
  gstRate: GstRate;
  taxableValue: string;
  gstAmount: string;
  total: string;
  receivedQuantity: string;
  rejectedQuantity: string;
  /** On vendor bills not rejected or cancelled (Phase 7.5). */
  billedQuantity: string;
}

export interface PurchaseOrderDto {
  id: string;
  poNumber: string;
  status: PurchaseOrderStatus;
  vendor: { id: string; vendorCode: string; name: string };
  request: { id: string; requestNumber: string };
  quotation: { id: string; quotationNumber: string } | null;
  warehouse: { id: string; code: string; name: string };
  project: { id: string; name: string } | null;
  orderDate: string;
  expectedDate: string | null;
  paymentTerms: string | null;
  notes: string | null;
  taxableValue: string;
  gstAmount: string;
  total: string;
  issuedAt: string | null;
  createdBy: MemberRefDto;
  createdAt: string;
  decidedAt: string | null;
  rejectionReason: string | null;
  closedReason: string | null;
  version: number;
}

export interface PurchaseOrderReceiptDto {
  id: string;
  documentNumber: string;
  documentDate: string;
  deliveryNote: string | null;
  totalValue: string | null;
  receivedBy: MemberRefDto;
}

export interface PurchaseOrderDetailDto extends PurchaseOrderDto {
  lines: PurchaseOrderLineDto[];
  approval: ApprovalRequestDto | null;
  receipts: PurchaseOrderReceiptDto[];
  /** Vendor bills against this order; null without `finance.bill.view`. */
  bills: PurchaseOrderBillDto[] | null;
}

export interface PurchaseOrderBillDto {
  id: string;
  billNumber: string;
  supplierInvoiceNumber: string;
  status: BillStatus;
  total: string;
}
