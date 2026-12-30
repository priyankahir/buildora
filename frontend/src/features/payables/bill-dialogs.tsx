'use client';

import { Plus } from 'lucide-react';
import { useFieldArray, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  MAX_BILL_LINES,
  directBillInputSchema,
  purchaseBillInputSchema,
  type PurchaseOrderDetailDto,
  type VendorBillDetailDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextareaField, TextField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { useAccounts } from '@/features/finance/api';
import { todayIn } from '@/features/finance/money';
import {
  LinesError,
  RemoveLine,
  gstOptions,
  useServerErrors,
} from '@/features/procurement/procurement-dialogs';
import { quantityGreater, subtractQuantity, trimDecimal } from '@/features/procurement/quantities';
import { ProjectSelectField } from '@/features/stock/catalog-dialogs';
import { formatQuantity, unitShort } from '@/features/stock/format';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatMoney } from '@/lib/format';
import { useCreateDirectBill, useCreatePurchaseBill, useVendorOptions } from './api';
import { TdsFields } from './common';

/** What is received and not billed yet on an order line. */
export const billableOf = (l: PurchaseOrderDetailDto['lines'][number]) =>
  subtractQuantity(l.receivedQuantity, l.billedQuantity);

/** Does the order have goods received but not billed? */
export const hasBillable = (order: PurchaseOrderDetailDto) =>
  order.lines.some((l) => quantityGreater(billableOf(l), '0'));

/**
 * Enter the supplier's invoice against a purchase order: each line bills at most what was
 * received and not billed yet. At the order's rate and GST it posts at once; a different
 * rate or GST sends it for approval.
 */
export function PurchaseBillDialog({
  order,
  open,
  onClose,
  onCreated,
}: {
  order: PurchaseOrderDetailDto;
  open: boolean;
  onClose: () => void;
  onCreated?: (bill: VendorBillDetailDto) => void;
}) {
  const { context } = useWorkspace();
  const create = useCreatePurchaseBill(context.organization.id);
  const billable = order.lines.filter((l) => quantityGreater(billableOf(l), '0'));
  const byId = new Map(order.lines.map((l) => [l.id, l]));
  const defaults = () => ({
    purchaseOrderId: order.id,
    supplierInvoiceNumber: '',
    invoiceDate: todayIn(context.settings.timeZone),
    dueDate: null,
    tdsSection: null,
    tdsRate: '0',
    notes: null,
    lines: billable.map((l) => ({
      orderLineId: l.id,
      quantity: billableOf(l),
      rate: trimDecimal(l.rate),
      gstRate: l.gstRate,
    })),
  });
  const form = useYupForm(purchaseBillInputSchema, { defaultValues: defaults() });
  const errors = useServerErrors(form);
  const lines = useFieldArray({ control: form.control, name: 'lines' });
  const watched = useWatch({ control: form.control, name: 'lines' });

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
      title={`Record a bill for ${order.poNumber}`}
      description={`The supplier’s invoice from ${order.vendor.name}. At the order’s rate and GST it is posted at once; otherwise it waits for approval.`}
      submitLabel="Record bill"
      isSubmitting={form.formState.isSubmitting}
      formError={errors.formError}
      onSubmit={form.handleSubmit(async (values) => {
        errors.setFormError(null);
        try {
          const bill = await create.mutateAsync(values);
          toast.success(
            bill.status === 'POSTED'
              ? `${bill.billNumber} posted`
              : `${bill.billNumber} sent for approval`,
          );
          close();
          onCreated?.(bill);
        } catch (e) {
          errors.handle(e, 'Could not record the bill.');
        }
      })}
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="supplierInvoiceNumber"
          label="Supplier’s invoice no."
          required
          autoComplete="off"
        />
        <TextField
          control={form.control}
          name="invoiceDate"
          label="Invoice date"
          required
          placeholder="YYYY-MM-DD"
          hint="Format YYYY-MM-DD"
        />
        <TextField
          control={form.control}
          name="dueDate"
          label="Due date"
          placeholder="YYYY-MM-DD"
          hint="When payment is due (optional)"
        />
        <div className="hidden sm:block" />
        <TdsFields control={form.control} />
      </div>
      <fieldset className="space-y-3">
        <legend className="text-[13px] font-medium">Items billed</legend>
        {lines.fields.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing received is left to bill.</p>
        ) : null}
        {lines.fields.map((line, i) => {
          const ol = byId.get(line.orderLineId);
          const name = ol?.item.name ?? '';
          const current = watched[i];
          const differs =
            ol !== undefined &&
            current !== undefined &&
            (trimDecimal(current.rate) !== trimDecimal(ol.rate) || current.gstRate !== ol.gstRate);
          return (
            <div
              key={line.id}
              role="group"
              aria-labelledby={`bill-line-${line.id}`}
              className="space-y-3 rounded-lg border p-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p id={`bill-line-${line.id}`} className="text-sm font-medium">
                    {name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Received, not billed {formatQuantity(ol ? billableOf(ol) : null, ol?.item.unit)}{' '}
                    · order rate {formatMoney(ol?.rate)} + {ol?.gstRate}% GST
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
                  label={ol ? `Quantity (${unitShort(ol.item.unit)})` : 'Quantity'}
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
                  hint="As invoiced, before GST"
                />
                <SelectField
                  control={form.control}
                  name={`lines.${i}.gstRate`}
                  label="GST"
                  required
                  options={gstOptions}
                />
              </div>
              {differs ? (
                <p className="text-xs text-warning-text">
                  Differs from the order: this bill will need approval.
                </p>
              ) : null}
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

const emptyDirectLine = { description: '', accountId: '', amount: '', gstRate: '18' as const };

/**
 * A bill without a purchase order (services, rent, utilities): lines go to expense
 * accounts. It always waits for approval by someone else.
 */
export function DirectBillDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated?: (bill: VendorBillDetailDto) => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreateDirectBill(orgId);
  const vendors = useVendorOptions(orgId, open);
  const accounts = useAccounts(orgId, open);
  const expenseOptions = (accounts.data ?? [])
    .filter((a) => a.type === 'EXPENSE' && a.isActive)
    .map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }));
  const vendorOptions = (vendors.data ?? [])
    .filter((v) => !v.archivedAt)
    .map((v) => ({ value: v.id, label: `${v.name} (${v.vendorCode})` }));
  const defaults = () => ({
    vendorId: '',
    projectId: null,
    supplierInvoiceNumber: '',
    invoiceDate: todayIn(context.settings.timeZone),
    dueDate: null,
    tdsSection: null,
    tdsRate: '0',
    notes: null,
    lines: [{ ...emptyDirectLine }],
  });
  const form = useYupForm(directBillInputSchema, { defaultValues: defaults() });
  const errors = useServerErrors(form);
  const lines = useFieldArray({ control: form.control, name: 'lines' });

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
      title="Record a bill without an order"
      description="Services, rent, utilities and other costs without a purchase order. It waits for approval by someone else before it is posted."
      submitLabel="Send for approval"
      isSubmitting={form.formState.isSubmitting}
      formError={errors.formError}
      onSubmit={form.handleSubmit(async (values) => {
        errors.setFormError(null);
        try {
          const bill = await create.mutateAsync(values);
          toast.success(`${bill.billNumber} sent for approval`);
          close();
          onCreated?.(bill);
        } catch (e) {
          errors.handle(e, 'Could not record the bill.');
        }
      })}
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <SelectField
          control={form.control}
          name="vendorId"
          label="Vendor"
          required
          options={vendorOptions}
          placeholder={vendors.isPending ? 'Loading…' : 'Choose a vendor'}
        />
        <ProjectSelectField
          control={form.control}
          name="projectId"
          label="Project"
          noneLabel="No project (organization cost)"
        />
        <TextField
          control={form.control}
          name="supplierInvoiceNumber"
          label="Supplier’s invoice no."
          required
          autoComplete="off"
        />
        <TextField
          control={form.control}
          name="invoiceDate"
          label="Invoice date"
          required
          placeholder="YYYY-MM-DD"
          hint="Format YYYY-MM-DD"
        />
        <TextField
          control={form.control}
          name="dueDate"
          label="Due date"
          placeholder="YYYY-MM-DD"
          hint="When payment is due (optional)"
        />
        <div className="hidden sm:block" />
        <TdsFields control={form.control} />
      </div>
      <fieldset className="space-y-3">
        <legend className="text-[13px] font-medium">Lines</legend>
        {accounts.isError ? (
          <p className="text-xs text-danger-text">
            The expense accounts could not be loaded (you need to view the chart of accounts).
          </p>
        ) : null}
        {lines.fields.map((line, i) => (
          <div
            key={line.id}
            role="group"
            aria-label={`Line ${String(i + 1)}`}
            className="grid items-start gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.8fr)_auto]"
          >
            <TextField
              control={form.control}
              name={`lines.${i}.description`}
              label="Description"
              required
              autoComplete="off"
            />
            <SelectField
              control={form.control}
              name={`lines.${i}.accountId`}
              label="Expense account"
              required
              options={expenseOptions}
            />
            <TextField
              control={form.control}
              name={`lines.${i}.amount`}
              label="Amount (₹)"
              required
              inputMode="decimal"
              autoComplete="off"
              hint="Before GST"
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
              name={`line ${String(i + 1)}`}
              disabled={lines.fields.length === 1}
              onRemove={() => {
                lines.remove(i);
              }}
            />
          </div>
        ))}
        <LinesError
          message={
            form.formState.errors.lines?.root?.message ?? form.formState.errors.lines?.message
          }
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={lines.fields.length >= MAX_BILL_LINES}
          onClick={() => {
            lines.append({ ...emptyDirectLine });
          }}
        >
          <Plus aria-hidden /> Add line
        </Button>
      </fieldset>
      <TextareaField control={form.control} name="notes" label="Notes" />
    </FormDialog>
  );
}
