'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import {
  useFieldArray,
  useWatch,
  type Control,
  type FieldPath,
  type FieldValues,
  type UseFormReturn,
} from 'react-hook-form';
import { toast } from 'sonner';
import {
  GST_RATES,
  MAX_PROCUREMENT_LINES,
  goodsReceiptInputSchema,
  procurementReasonSchema,
  purchaseOrderInputSchema,
  purchaseRequestInputSchema,
  quotationInputSchema,
  type PurchaseOrderDetailDto,
  type PurchaseRequestDetailDto,
  type QuotationDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextareaField, TextField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { errorText } from '@/features/customers/errors';
import { useItemOptions, useWarehouses } from '@/features/stock/api';
import { ProjectSelectField } from '@/features/stock/catalog-dialogs';
import { formatQuantity, todayIso, unitShort } from '@/features/stock/format';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import {
  useCreatePurchaseOrder,
  useCreatePurchaseRequest,
  useReceiveGoods,
  useRecordQuotation,
  useSupplierOptions,
} from './api';
import { quantityGreater, remainingToOrder, subtractQuantity, trimDecimal } from './quantities';

export const gstOptions = GST_RATES.map((r) => ({ value: r, label: `${r}%` }));

/** Server field paths use "lines[0].rate"; React Hook Form uses "lines.0.rate". */
export function useServerErrors<T extends FieldValues>(form: UseFormReturn<T>) {
  const [formError, setFormError] = useState<string | null>(null);
  const handle = (e: unknown, fallback: string) => {
    if (!(e instanceof ApiError) || e.details.length === 0) {
      setFormError(errorText(e, fallback));
      return;
    }
    const rest: string[] = [];
    for (const d of e.details) {
      const path = (d.field ?? '').replace(/\[(\d+)\]/g, '.$1');
      if (path && (path.split('.')[0] ?? '') in form.getValues()) {
        form.setError(path as FieldPath<T>, { type: 'server', message: d.message });
      } else {
        rest.push(d.message);
      }
    }
    if (rest.length > 0) setFormError(rest.join(' '));
  };
  return { formError, setFormError, handle };
}

export function LinesError({ message }: { message: string | undefined }) {
  return message ? (
    <p role="alert" className="text-xs text-danger-text">
      {message}
    </p>
  ) : null;
}

export function RemoveLine({
  index,
  disabled,
  onRemove,
  name,
}: {
  index: number;
  disabled: boolean;
  onRemove: () => void;
  name: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="mt-6 justify-self-end"
      disabled={disabled}
      aria-label={`Remove ${name || `item ${String(index + 1)}`}`}
      onClick={onRemove}
    >
      <Trash2 aria-hidden />
    </Button>
  );
}

/** One fixed item (from a request or order) with its fields beside it. */
function LineShell({
  title,
  detail,
  children,
}: {
  title: string;
  detail: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      className="grid items-start gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
    >
      <div className="pt-1">
        <p id={titleId} className="text-sm font-medium">
          {title}
        </p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
      {children}
    </div>
  );
}

// ─── New purchase request ───────────────────────────────────────────────────────

export function PurchaseRequestDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated?: (request: PurchaseRequestDetailDto) => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreatePurchaseRequest(orgId);
  const warehouses = useWarehouses(orgId, false, open);
  const items = useItemOptions(orgId, open);
  const form = useYupForm(purchaseRequestInputSchema, {
    defaultValues: {
      warehouseId: '',
      projectId: null,
      neededBy: null,
      notes: null,
      lines: [{ itemId: '', quantity: '', estimatedRate: null }],
    },
  });
  const errors = useServerErrors(form);
  const lines = useFieldArray({ control: form.control, name: 'lines' });
  const watched = useWatch({ control: form.control, name: 'lines' });
  const warehouseId = useWatch({ control: form.control, name: 'warehouseId' });
  const store = (warehouses.data ?? []).find((w) => w.id === warehouseId);
  const unitOf = new Map((items.data ?? []).map((i) => [i.id, i.unit]));

  const close = () => {
    onClose();
    errors.setFormError(null);
    form.reset();
  };

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="New purchase request"
      description="Ask for materials. Purchasing can order them once the request is approved."
      submitLabel="Send for approval"
      isSubmitting={form.formState.isSubmitting}
      formError={errors.formError}
      onSubmit={form.handleSubmit(async (values) => {
        errors.setFormError(null);
        try {
          const created = await create.mutateAsync({
            ...values,
            projectId: store?.project ? null : values.projectId,
          });
          toast.success(`${created.requestNumber} sent for approval`);
          close();
          onCreated?.(created);
        } catch (e) {
          errors.handle(e, 'Could not create the request.');
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          control={form.control}
          name="warehouseId"
          label="Deliver to store"
          required
          options={(warehouses.data ?? []).map((w) => ({
            value: w.id,
            label: `${w.code} · ${w.name}${w.project ? ` (${w.project.name})` : ''}`,
          }))}
          placeholder={warehouses.isPending ? 'Loading…' : 'Select…'}
        />
        {store?.project ? (
          <p className="self-end pb-2 text-xs text-muted-foreground">
            For {store.project.name} (the store’s project).
          </p>
        ) : (
          <ProjectSelectField
            control={form.control}
            name="projectId"
            label="For project"
            noneLabel="General stock (no project)"
          />
        )}
        <TextField
          control={form.control}
          name="neededBy"
          label="Needed by"
          placeholder="YYYY-MM-DD"
          hint="Format YYYY-MM-DD"
          className="sm:max-w-48"
        />
      </div>

      <fieldset className="space-y-3">
        <legend className="text-[13px] font-medium">Items</legend>
        {lines.fields.map((line, i) => {
          const unit = unitOf.get(watched[i]?.itemId ?? '');
          return (
            <div
              key={line.id}
              className="grid items-start gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
            >
              <SelectField
                control={form.control}
                name={`lines.${i}.itemId`}
                label={`Item ${String(i + 1)}`}
                required
                options={(items.data ?? []).map((it) => ({
                  value: it.id,
                  label: `${it.name} (${it.itemCode})`,
                }))}
                placeholder={items.isPending ? 'Loading…' : 'Select…'}
              />
              <TextField
                control={form.control}
                name={`lines.${i}.quantity`}
                label={unit ? `Quantity (${unitShort(unit)})` : 'Quantity'}
                required
                inputMode="decimal"
                autoComplete="off"
              />
              <TextField
                control={form.control}
                name={`lines.${i}.estimatedRate`}
                label="Expected rate (₹)"
                inputMode="decimal"
                autoComplete="off"
                hint="Per unit, before GST"
              />
              <RemoveLine
                index={i}
                name=""
                disabled={lines.fields.length === 1}
                onRemove={() => {
                  lines.remove(i);
                }}
              />
            </div>
          );
        })}
        <LinesError
          message={
            form.formState.errors.lines?.root?.message ?? form.formState.errors.lines?.message
          }
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={lines.fields.length >= MAX_PROCUREMENT_LINES}
          onClick={() => {
            lines.append({ itemId: '', quantity: '', estimatedRate: null });
          }}
        >
          <Plus aria-hidden /> Add item
        </Button>
      </fieldset>
      <TextareaField
        control={form.control}
        name="notes"
        label="Notes"
        hint="e.g. For the 3rd floor slab"
      />
    </FormDialog>
  );
}

// ─── Record a quotation ─────────────────────────────────────────────────────────

function SupplierField<T extends FieldValues>({
  control,
  name,
  open,
}: {
  control: Control<T>;
  name: FieldPath<T>;
  open: boolean;
}) {
  const { context } = useWorkspace();
  const suppliers = useSupplierOptions(context.organization.id, open);
  return (
    <SelectField
      control={control}
      name={name}
      label="Supplier"
      required
      options={(suppliers.data ?? []).map((v) => ({
        value: v.id,
        label: `${v.name} (${v.vendorCode})`,
      }))}
      placeholder={suppliers.isPending ? 'Loading…' : 'Select…'}
    />
  );
}

export function QuotationDialog({
  request,
  open,
  onClose,
}: {
  request: PurchaseRequestDetailDto;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const record = useRecordQuotation(context.organization.id);
  const defaults = () => ({
    vendorId: '',
    vendorReference: null,
    quotationDate: todayIso(context.settings.timeZone),
    validUntil: null,
    deliveryDays: null,
    notes: null,
    lines: request.lines.map((l) => ({ requestLineId: l.id, rate: '', gstRate: '18' as const })),
  });
  const form = useYupForm(quotationInputSchema, { defaultValues: defaults() });
  const errors = useServerErrors(form);
  const lines = useFieldArray({ control: form.control, name: 'lines' });
  const byId = new Map(request.lines.map((l) => [l.id, l]));

  const close = () => {
    onClose();
    errors.setFormError(null);
    form.reset(defaults());
  };

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={`Record a quotation for ${request.requestNumber}`}
      description="Rates per unit before GST, for the requested quantities. Remove the items the supplier did not quote for."
      submitLabel="Record quotation"
      isSubmitting={form.formState.isSubmitting}
      formError={errors.formError}
      onSubmit={form.handleSubmit(async (values) => {
        errors.setFormError(null);
        try {
          const q = await record.mutateAsync({ requestId: request.id, input: values });
          toast.success(`${q.quotationNumber} recorded`);
          close();
        } catch (e) {
          errors.handle(e, 'Could not record the quotation.');
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SupplierField control={form.control} name="vendorId" open={open} />
        <TextField
          control={form.control}
          name="vendorReference"
          label="Supplier’s quotation no."
          autoComplete="off"
        />
        <TextField
          control={form.control}
          name="quotationDate"
          label="Quotation date"
          required
          placeholder="YYYY-MM-DD"
          hint="Format YYYY-MM-DD"
        />
        <TextField
          control={form.control}
          name="validUntil"
          label="Valid until"
          placeholder="YYYY-MM-DD"
          hint="Format YYYY-MM-DD"
        />
        <TextField
          control={form.control}
          name="deliveryDays"
          label="Delivery (days)"
          inputMode="numeric"
          autoComplete="off"
          className="sm:max-w-48"
        />
      </div>
      <fieldset className="space-y-3">
        <legend className="text-[13px] font-medium">Quoted items</legend>
        {lines.fields.map((line, i) => {
          const rl = byId.get(line.requestLineId);
          const name = rl?.item.name ?? '';
          return (
            <LineShell
              key={line.id}
              title={name}
              detail={`Requested ${formatQuantity(rl?.quantity, rl?.item.unit)}`}
            >
              <TextField
                control={form.control}
                name={`lines.${i}.rate`}
                label="Rate (₹)"
                required
                inputMode="decimal"
                autoComplete="off"
              />
              <SelectField
                control={form.control}
                name={`lines.${i}.gstRate`}
                label="GST"
                required
                options={gstOptions}
              />
              <RemoveLine
                index={i}
                name={name}
                disabled={lines.fields.length === 1}
                onRemove={() => {
                  lines.remove(i);
                }}
              />
            </LineShell>
          );
        })}
        <LinesError
          message={
            form.formState.errors.lines?.root?.message ?? form.formState.errors.lines?.message
          }
        />
      </fieldset>
      <TextareaField control={form.control} name="notes" label="Notes" />
    </FormDialog>
  );
}

// ─── Create a purchase order ────────────────────────────────────────────────────

/**
 * Raise an order from an approved request: from a chosen quotation (its supplier, items
 * and rates) or directly. Quantities start at what is still to be ordered.
 */
export function PurchaseOrderDialog({
  request,
  quotation,
  open,
  onClose,
  onCreated,
}: {
  request: PurchaseRequestDetailDto;
  quotation: QuotationDto | null;
  open: boolean;
  onClose: () => void;
  onCreated?: (order: PurchaseOrderDetailDto) => void;
}) {
  const { context } = useWorkspace();
  const create = useCreatePurchaseOrder(context.organization.id);
  const open_ = request.lines.filter((l) => quantityGreater(remainingToOrder(l), '0'));
  const quoted = new Map((quotation?.lines ?? []).map((l) => [l.requestLineId, l]));
  const defaults = () => ({
    requestId: request.id,
    quotationId: quotation?.id ?? null,
    vendorId: quotation?.vendor.id ?? '',
    expectedDate: null,
    paymentTerms: null,
    notes: null,
    lines: open_
      .filter((l) => !quotation || quoted.has(l.id))
      .map((l) => {
        const q = quoted.get(l.id);
        return {
          requestLineId: l.id,
          quantity: remainingToOrder(l),
          rate: trimDecimal(q?.rate ?? l.estimatedRate ?? ''),
          gstRate: q?.gstRate ?? ('18' as const),
        };
      }),
  });
  const form = useYupForm(purchaseOrderInputSchema, { defaultValues: defaults() });
  const errors = useServerErrors(form);
  const lines = useFieldArray({ control: form.control, name: 'lines' });
  const byId = new Map(request.lines.map((l) => [l.id, l]));

  const close = () => {
    onClose();
    errors.setFormError(null);
    form.reset(defaults());
  };

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={
        quotation
          ? `Order from ${quotation.vendor.name}`
          : `Create a purchase order for ${request.requestNumber}`
      }
      description={
        quotation
          ? `Based on quotation ${quotation.quotationNumber}. The order then waits for approval.`
          : 'Ordered without comparing quotations. The order then waits for approval.'
      }
      submitLabel="Send for approval"
      isSubmitting={form.formState.isSubmitting}
      formError={errors.formError}
      onSubmit={form.handleSubmit(async (values) => {
        errors.setFormError(null);
        try {
          const order = await create.mutateAsync(values);
          toast.success(`${order.poNumber} sent for approval`);
          close();
          onCreated?.(order);
        } catch (e) {
          errors.handle(e, 'Could not create the order.');
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {quotation ? (
          <p className="text-sm">
            <span className="text-muted-foreground">Supplier: </span>
            <span className="font-medium">{quotation.vendor.name}</span>
          </p>
        ) : (
          <SupplierField control={form.control} name="vendorId" open={open} />
        )}
        <TextField
          control={form.control}
          name="expectedDate"
          label="Expected delivery"
          placeholder="YYYY-MM-DD"
          hint="Format YYYY-MM-DD"
        />
        <TextField
          control={form.control}
          name="paymentTerms"
          label="Payment terms"
          hint="e.g. 30 days from delivery"
          autoComplete="off"
        />
      </div>
      <fieldset className="space-y-3">
        <legend className="text-[13px] font-medium">Items to order</legend>
        {lines.fields.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing is left to order.</p>
        ) : null}
        {lines.fields.map((line, i) => {
          const rl = byId.get(line.requestLineId);
          const name = rl?.item.name ?? '';
          return (
            <div
              key={line.id}
              role="group"
              aria-labelledby={`order-line-${line.id}`}
              className="space-y-3 rounded-lg border p-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p id={`order-line-${line.id}`} className="text-sm font-medium">
                    {name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Still to order {formatQuantity(rl ? remainingToOrder(rl) : null, rl?.item.unit)}
                  </p>
                </div>
                <RemoveLine
                  index={i}
                  name={name}
                  disabled={lines.fields.length === 1}
                  onRemove={() => {
                    lines.remove(i);
                  }}
                />
              </div>
              <div className="grid items-start gap-3 sm:grid-cols-3">
                <TextField
                  control={form.control}
                  name={`lines.${i}.quantity`}
                  label={rl ? `Quantity (${unitShort(rl.item.unit)})` : 'Quantity'}
                  required
                  inputMode="decimal"
                  autoComplete="off"
                />
                <TextField
                  control={form.control}
                  name={`lines.${i}.rate`}
                  label="Rate (₹)"
                  required
                  inputMode="decimal"
                  autoComplete="off"
                  hint="Per unit, before GST"
                />
                <SelectField
                  control={form.control}
                  name={`lines.${i}.gstRate`}
                  label="GST"
                  required
                  options={gstOptions}
                />
              </div>
            </div>
          );
        })}
        <LinesError
          message={
            form.formState.errors.lines?.root?.message ?? form.formState.errors.lines?.message
          }
        />
      </fieldset>
      <TextareaField control={form.control} name="notes" label="Notes" />
    </FormDialog>
  );
}

// ─── Receive goods ──────────────────────────────────────────────────────────────

export function ReceiveGoodsDialog({
  order,
  open,
  onClose,
}: {
  order: PurchaseOrderDetailDto;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const receive = useReceiveGoods(context.organization.id);
  const outstanding = (l: PurchaseOrderDetailDto['lines'][number]) =>
    subtractQuantity(l.quantity, l.receivedQuantity);
  const defaults = () => ({
    documentDate: todayIso(context.settings.timeZone),
    deliveryNote: null,
    notes: null,
    lines: order.lines
      .filter((l) => quantityGreater(outstanding(l), '0'))
      .map((l) => ({ orderLineId: l.id, quantity: outstanding(l), rejectedQuantity: null })),
  });
  const form = useYupForm(goodsReceiptInputSchema, { defaultValues: defaults() });
  const errors = useServerErrors(form);
  const lines = useFieldArray({ control: form.control, name: 'lines' });
  const byId = new Map(order.lines.map((l) => [l.id, l]));

  const close = () => {
    onClose();
    errors.setFormError(null);
    form.reset(defaults());
  };

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={`Receive goods against ${order.poNumber}`}
      description={`Accepted quantities go into ${order.warehouse.code} at the order rate. Rejected goods are recorded but not stocked.`}
      submitLabel="Record receipt"
      isSubmitting={form.formState.isSubmitting}
      formError={errors.formError}
      onSubmit={form.handleSubmit(async (values) => {
        errors.setFormError(null);
        try {
          const updated = await receive.mutateAsync({ id: order.id, input: values });
          const grn = updated.receipts.at(-1);
          toast.success(`${grn?.documentNumber ?? 'Receipt'} recorded`);
          close();
        } catch (e) {
          errors.handle(e, 'Could not record the receipt.');
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="documentDate"
          label="Received on"
          required
          placeholder="YYYY-MM-DD"
          hint="Format YYYY-MM-DD"
        />
        <TextField
          control={form.control}
          name="deliveryNote"
          label="Delivery note / challan no."
          autoComplete="off"
        />
      </div>
      <fieldset className="space-y-3">
        <legend className="text-[13px] font-medium">Items received</legend>
        {lines.fields.map((line, i) => {
          const ol = byId.get(line.orderLineId);
          const name = ol?.item.name ?? '';
          const unit = ol ? ` (${unitShort(ol.item.unit)})` : '';
          return (
            <LineShell
              key={line.id}
              title={name}
              detail={`Still due ${formatQuantity(ol ? outstanding(ol) : null, ol?.item.unit)}`}
            >
              <TextField
                control={form.control}
                name={`lines.${i}.quantity`}
                label={`Accepted${unit}`}
                required
                inputMode="decimal"
                autoComplete="off"
              />
              <TextField
                control={form.control}
                name={`lines.${i}.rejectedQuantity`}
                label={`Rejected${unit}`}
                inputMode="decimal"
                autoComplete="off"
              />
              <RemoveLine
                index={i}
                name={name}
                disabled={lines.fields.length === 1}
                onRemove={() => {
                  lines.remove(i);
                }}
              />
            </LineShell>
          );
        })}
        <LinesError
          message={
            form.formState.errors.lines?.root?.message ?? form.formState.errors.lines?.message
          }
        />
      </fieldset>
      <TextareaField control={form.control} name="notes" label="Notes" />
    </FormDialog>
  );
}

// ─── Close / cancel with a reason ───────────────────────────────────────────────

export function ReasonDialog({
  open,
  title,
  description,
  submitLabel,
  version,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  description: string;
  submitLabel: string;
  version: number;
  onClose: () => void;
  /** Throws to keep the dialog open; the message is shown in the form. */
  onSubmit: (input: { reason: string; version: number }) => Promise<void>;
}) {
  const form = useYupForm(procurementReasonSchema, { defaultValues: { reason: '', version } });
  const [formError, setFormError] = useState<string | null>(null);
  const close = () => {
    onClose();
    setFormError(null);
    form.reset({ reason: '', version });
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={title}
      description={description}
      submitLabel={submitLabel}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          await onSubmit({ reason: values.reason, version });
          close();
        } catch (e) {
          setFormError(errorText(e, 'Could not save.'));
        }
      })}
    >
      <TextareaField control={form.control} name="reason" label="Reason" required />
    </FormDialog>
  );
}
