'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useFieldArray, useWatch, type FieldPath } from 'react-hook-form';
import { toast } from 'sonner';
import type { ObjectSchema } from 'yup';
import {
  ADJUSTMENT_REASON_LABELS,
  ADJUSTMENT_REASONS,
  MAX_STOCK_LINES,
  stockAdjustmentSchema,
  stockIssueSchema,
  stockReturnSchema,
  stockTransferSchema,
  type AdjustmentReason,
  type StockDocumentDetailDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextareaField, TextField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { errorText } from '@/features/customers/errors';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import {
  useBalances,
  useItemOptions,
  useRecordMovement,
  useWarehouses,
  type MovementInput,
  type MovementKind,
} from './api';
import { ProjectSelectField } from './catalog-dialogs';
import { formatQuantity, todayIso, unitShort } from './format';

/** One form shape for all four movements; each kind validates with its shared schema. */
interface MovementValues {
  warehouseId: string;
  toWarehouseId?: string;
  projectId?: string;
  reason?: AdjustmentReason;
  documentDate: string;
  notes?: string | null;
  lines: { itemId: string; quantity: string; direction?: 'IN' | 'OUT'; unitCost?: string | null }[];
}

const SCHEMAS = {
  ISSUE: stockIssueSchema,
  RETURN: stockReturnSchema,
  TRANSFER: stockTransferSchema,
  ADJUSTMENT: stockAdjustmentSchema,
} as const;

export const MOVEMENT_TEXT: Record<
  MovementKind,
  { title: string; description: string; submit: string; done: string }
> = {
  ISSUE: {
    title: 'Issue to site',
    description: 'Material leaves the store for a project’s site, valued at average cost.',
    submit: 'Issue stock',
    done: 'issued',
  },
  RETURN: {
    title: 'Return from site',
    description: 'Unused material comes back into the store it was issued from.',
    submit: 'Record return',
    done: 'recorded',
  },
  TRANSFER: {
    title: 'Transfer between stores',
    description: 'Material moves from one store to another at the same value.',
    submit: 'Transfer stock',
    done: 'transferred',
  },
  ADJUSTMENT: {
    title: 'Request adjustment',
    description:
      'Opening stock, a count difference or damage. Stock changes only once someone else approves it.',
    submit: 'Send for approval',
    done: 'sent for approval',
  },
};

const reasonOptions = ADJUSTMENT_REASONS.map((r) => ({
  value: r,
  label: ADJUSTMENT_REASON_LABELS[r],
}));
const directionOptions = [
  { value: 'IN', label: 'Add (in)' },
  { value: 'OUT', label: 'Remove (out)' },
];

const emptyLine = (kind: MovementKind): MovementValues['lines'][number] =>
  kind === 'ADJUSTMENT'
    ? { itemId: '', quantity: '', direction: 'IN', unitCost: '' }
    : { itemId: '', quantity: '' };

/** Only the fields the kind's endpoint takes. */
function payload(kind: MovementKind, v: MovementValues): MovementInput {
  const base = { warehouseId: v.warehouseId, documentDate: v.documentDate, notes: v.notes ?? null };
  const lines = v.lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity }));
  if (kind === 'TRANSFER') return { ...base, toWarehouseId: v.toWarehouseId ?? '', lines };
  if (kind === 'ADJUSTMENT') {
    return {
      ...base,
      reason: v.reason ?? 'OTHER',
      lines: v.lines.map((l) => ({
        itemId: l.itemId,
        quantity: l.quantity,
        direction: l.direction ?? 'IN',
        unitCost: l.direction === 'IN' ? (l.unitCost ?? null) : null,
      })),
    } as MovementInput;
  }
  return { ...base, projectId: v.projectId ?? '', lines };
}

/**
 * Record a stock movement with one or more lines. Issues, returns and transfers post at
 * once; an adjustment waits for approval. "In stock" under each line is the source
 * store's current quantity (the server checks again under a lock).
 */
export function MovementDialog({
  kind,
  open,
  onClose,
  onRecorded,
  defaults,
}: {
  kind: MovementKind;
  open: boolean;
  onClose: () => void;
  onRecorded?: (doc: StockDocumentDetailDto) => void;
  defaults?: { warehouseId?: string; projectId?: string };
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const text = MOVEMENT_TEXT[kind];
  const record = useRecordMovement(orgId);
  const warehouses = useWarehouses(orgId, false, open);
  const items = useItemOptions(orgId, open);
  const [formError, setFormError] = useState<string | null>(null);

  const form = useYupForm(SCHEMAS[kind] as unknown as ObjectSchema<MovementValues>, {
    defaultValues: {
      warehouseId: defaults?.warehouseId ?? '',
      ...(kind === 'TRANSFER' ? { toWarehouseId: '' } : {}),
      ...(kind === 'ISSUE' || kind === 'RETURN' ? { projectId: defaults?.projectId ?? '' } : {}),
      ...(kind === 'ADJUSTMENT' ? { reason: 'PHYSICAL_COUNT' as const } : {}),
      documentDate: todayIso(context.settings.timeZone),
      notes: null,
      lines: [emptyLine(kind)],
    },
  });
  const lines = useFieldArray({ control: form.control, name: 'lines' });
  const watched = useWatch({ control: form.control, name: 'lines' });
  const warehouseId = useWatch({ control: form.control, name: 'warehouseId' });
  const reason = useWatch({ control: form.control, name: 'reason' });
  const balances = useBalances(
    orgId,
    { warehouseId: warehouseId || undefined },
    open && Boolean(warehouseId),
  );
  const inStock = new Map((balances.data ?? []).map((b) => [b.item.id, b.quantity]));

  const warehouseOptions = (warehouses.data ?? []).map((w) => ({
    value: w.id,
    label: `${w.code} · ${w.name}${w.project ? ` (${w.project.name})` : ''}`,
  }));
  const itemOptions = (items.data ?? []).map((i) => ({
    value: i.id,
    label: `${i.name} (${i.itemCode})`,
  }));
  const unitOf = new Map((items.data ?? []).map((i) => [i.id, i.unit]));

  const close = () => {
    onClose();
    setFormError(null);
    form.reset();
  };

  /** Server field paths use "lines[0].quantity"; React Hook Form uses "lines.0.quantity". */
  const showServerErrors = (e: ApiError) => {
    const rest: string[] = [];
    for (const d of e.details) {
      const path = (d.field ?? '').replace(/\[(\d+)\]/g, '.$1');
      if (path && (path.startsWith('lines.') || path in form.getValues())) {
        form.setError(path as FieldPath<MovementValues>, { type: 'server', message: d.message });
      } else {
        rest.push(d.message);
      }
    }
    if (rest.length > 0) setFormError(rest.join(' '));
  };

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={text.title}
      description={text.description}
      submitLabel={text.submit}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          const doc = await record.mutateAsync({ kind, input: payload(kind, values) });
          toast.success(`${doc.documentNumber} ${text.done}`);
          close();
          onRecorded?.(doc);
        } catch (e) {
          if (e instanceof ApiError && e.details.length > 0) showServerErrors(e);
          else setFormError(errorText(e, 'Could not record the movement.'));
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          control={form.control}
          name="warehouseId"
          label={kind === 'TRANSFER' ? 'From warehouse' : 'Warehouse'}
          required
          options={warehouseOptions}
          placeholder={warehouses.isPending ? 'Loading…' : 'Select…'}
        />
        {kind === 'TRANSFER' ? (
          <SelectField
            control={form.control}
            name="toWarehouseId"
            label="To warehouse"
            required
            options={warehouseOptions.filter((o) => o.value !== warehouseId)}
          />
        ) : null}
        {kind === 'ISSUE' || kind === 'RETURN' ? (
          <ProjectSelectField
            control={form.control}
            name="projectId"
            label={kind === 'ISSUE' ? 'Issue to project' : 'Returned from project'}
            required
          />
        ) : null}
        {kind === 'ADJUSTMENT' ? (
          <SelectField
            control={form.control}
            name="reason"
            label="Reason"
            required
            options={reasonOptions}
          />
        ) : null}
        <TextField
          control={form.control}
          name="documentDate"
          label="Date"
          placeholder="YYYY-MM-DD"
          hint="Format YYYY-MM-DD"
          required
          className="sm:max-w-48"
        />
      </div>

      <fieldset className="space-y-3">
        <legend className="text-[13px] font-medium">Items</legend>
        {lines.fields.map((line, i) => {
          const current = watched[i];
          const itemId = current?.itemId ?? '';
          const unit = unitOf.get(itemId);
          const goingOut =
            kind === 'ISSUE' ||
            kind === 'TRANSFER' ||
            (kind === 'ADJUSTMENT' && current?.direction === 'OUT');
          const available = itemId && warehouseId ? (inStock.get(itemId) ?? '0') : null;
          return (
            <div
              key={line.id}
              className="grid items-start gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]"
            >
              <SelectField
                control={form.control}
                name={`lines.${i}.itemId`}
                label={`Item ${String(i + 1)}`}
                required
                options={itemOptions}
                placeholder={items.isPending ? 'Loading…' : 'Select…'}
              />
              <TextField
                control={form.control}
                name={`lines.${i}.quantity`}
                label={unit ? `Quantity (${unitShort(unit)})` : 'Quantity'}
                required
                inputMode="decimal"
                autoComplete="off"
                hint={
                  goingOut && available !== null
                    ? `In stock: ${formatQuantity(available, unit)}`
                    : undefined
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="mt-6 justify-self-end"
                disabled={lines.fields.length === 1}
                aria-label={`Remove item ${String(i + 1)}`}
                onClick={() => {
                  lines.remove(i);
                }}
              >
                <Trash2 aria-hidden />
              </Button>
              {kind === 'ADJUSTMENT' ? (
                <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
                  <SelectField
                    control={form.control}
                    name={`lines.${i}.direction`}
                    label="Change"
                    required
                    options={directionOptions}
                  />
                  {current?.direction === 'IN' ? (
                    <TextField
                      control={form.control}
                      name={`lines.${i}.unitCost`}
                      label="Rate per unit (₹)"
                      required
                      inputMode="decimal"
                      autoComplete="off"
                      hint="What the material is worth"
                    />
                  ) : (
                    <p className="self-end pb-2 text-xs text-muted-foreground">
                      Valued at the store’s average cost when approved.
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
        {form.formState.errors.lines?.root?.message || form.formState.errors.lines?.message ? (
          <p role="alert" className="text-xs text-danger-text">
            {form.formState.errors.lines.root?.message ?? form.formState.errors.lines.message}
          </p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={lines.fields.length >= MAX_STOCK_LINES}
          onClick={() => {
            lines.append(emptyLine(kind));
          }}
        >
          <Plus aria-hidden /> Add item
        </Button>
      </fieldset>

      <TextareaField
        control={form.control}
        name="notes"
        label="Notes"
        required={kind === 'ADJUSTMENT' && reason === 'OTHER'}
        hint={kind === 'ISSUE' ? 'e.g. For 3rd floor slab, Tower A' : undefined}
      />
    </FormDialog>
  );
}
