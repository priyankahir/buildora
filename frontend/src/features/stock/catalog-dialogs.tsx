'use client';

import { useId, useState } from 'react';
import { Controller, type Control, type FieldPath, type FieldValues } from 'react-hook-form';
import { toast } from 'sonner';
import {
  inventoryItemInputSchema,
  warehouseInputSchema,
  type InventoryItemDto,
  type InventoryItemInput,
  type WarehouseDto,
  type WarehouseInput,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import {
  FieldShell,
  SelectField,
  TextareaField,
  TextField,
} from '@/components/shared/form/form-fields';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { errorText, isInvalidState, isStaleWrite } from '@/features/customers/errors';
import { useProjects } from '@/features/projects/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import {
  useCreateItem,
  useCreateWarehouse,
  useRefreshStock,
  useUpdateItem,
  useUpdateWarehouse,
} from './api';
import { unitOptions } from './format';

const STALE =
  'Someone else changed this while you were editing. The latest details are now shown (your changes are kept). Check them and save again.';

/** Shared error handling of the catalog forms: field errors inline, the rest above. */
async function handleSaveError(
  e: unknown,
  opts: {
    editing: boolean;
    setFormError: (m: string) => void;
    applyFields: (details: ApiError['details']) => string[];
    refresh: () => Promise<void>;
    fallback: string;
  },
) {
  if (opts.editing && isStaleWrite(e) && !(e instanceof ApiError && e.details.length > 0)) {
    opts.setFormError(STALE);
    await opts.refresh();
  } else if (opts.editing && isInvalidState(e)) {
    opts.setFormError(errorText(e, 'This can no longer be changed.'));
    await opts.refresh();
  } else if (e instanceof ApiError && e.details.length > 0) {
    const rest = opts.applyFields(e.details);
    if (rest.length > 0) opts.setFormError(rest.join(' '));
  } else {
    opts.setFormError(errorText(e, opts.fallback));
  }
}

const itemValues = (item: InventoryItemDto | null): InventoryItemInput => ({
  name: item?.name ?? '',
  category: item?.category ?? null,
  unit: item?.unit ?? 'NOS',
  reorderLevel: item?.reorderLevel ?? null,
  description: item?.description ?? null,
});

/** Create an item (item = null) or edit one (the unit is fixed once stock has moved). */
export function ItemFormDialog({
  open,
  item,
  onClose,
}: {
  open: boolean;
  item: InventoryItemDto | null;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreateItem(orgId);
  const update = useUpdateItem(orgId);
  const refresh = useRefreshStock(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(inventoryItemInputSchema, {
    values: itemValues(item),
    resetOptions: { keepDirtyValues: true },
  });

  const close = () => {
    onClose();
    setFormError(null);
    form.reset();
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={item ? `Edit ${item.name}` : 'New item'}
      description={item ? undefined : 'A material you keep in stock. Its code is given on saving.'}
      submitLabel={item ? 'Save changes' : 'Create item'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          if (item) {
            await update.mutateAsync({
              itemId: item.id,
              input: { ...values, version: item.version },
            });
            toast.success('Item saved');
          } else {
            const created = await create.mutateAsync(values);
            toast.success(`Item ${created.itemCode} created`);
          }
          close();
        } catch (e) {
          await handleSaveError(e, {
            editing: item !== null,
            setFormError,
            applyFields: (d) => applyServerFieldErrors(form, d),
            refresh,
            fallback: 'Could not save the item.',
          });
        }
      })}
    >
      <TextField
        control={form.control}
        name="name"
        label="Name"
        required
        placeholder="e.g. Cement OPC 53 grade"
        autoComplete="off"
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          control={form.control}
          name="unit"
          label="Unit"
          required
          options={unitOptions}
          hint="Fixed once stock has moved"
        />
        <TextField
          control={form.control}
          name="category"
          label="Category"
          placeholder="e.g. Cement, Steel"
        />
      </div>
      <TextField
        control={form.control}
        name="reorderLevel"
        label="Reorder level"
        inputMode="decimal"
        hint="Marked “Low stock” when the total across stores falls to this or below"
        className="sm:max-w-60"
      />
      <TextareaField control={form.control} name="description" label="Description" />
    </FormDialog>
  );
}

const warehouseValues = (w: WarehouseDto | null): WarehouseInput => ({
  code: w?.code ?? '',
  name: w?.name ?? '',
  projectId: w?.project?.id ?? null,
  address: w?.address ?? null,
});

const NONE = '__none__';

/**
 * Pick an active project. With `noneLabel` the field may be empty (stored as null):
 * the select shows that label as a real option, so a choice can be undone.
 */
export function ProjectSelectField<T extends FieldValues>({
  control,
  name,
  label,
  hint,
  required,
  noneLabel,
}: {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  hint?: string;
  required?: boolean;
  noneLabel?: string;
}) {
  const id = useId();
  const { context } = useWorkspace();
  const projects = useProjects(context.organization.id);
  const options = (projects.data?.data ?? []).map((p) => ({ value: p.id, label: p.name }));
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const error = fieldState.error?.message;
        const value = (field.value as string | null | undefined) ?? (noneLabel ? NONE : '');
        return (
          <FieldShell id={id} label={label} hint={hint} error={error} required={required}>
            <Select
              value={value}
              onValueChange={(next) => {
                field.onChange(next === NONE ? null : next);
              }}
              name={field.name}
            >
              <SelectTrigger
                id={id}
                ref={field.ref}
                onBlur={field.onBlur}
                className="w-full"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
              >
                <SelectValue placeholder={projects.isPending ? 'Loading projects…' : 'Select…'} />
              </SelectTrigger>
              <SelectContent>
                {noneLabel ? <SelectItem value={NONE}>{noneLabel}</SelectItem> : null}
                {options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldShell>
        );
      }}
    />
  );
}

/** Create a warehouse (central store or a project's site store) or edit one. */
export function WarehouseFormDialog({
  open,
  warehouse,
  onClose,
}: {
  open: boolean;
  warehouse: WarehouseDto | null;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreateWarehouse(orgId);
  const update = useUpdateWarehouse(orgId);
  const refresh = useRefreshStock(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(warehouseInputSchema, {
    values: warehouseValues(warehouse),
    resetOptions: { keepDirtyValues: true },
  });

  const close = () => {
    onClose();
    setFormError(null);
    form.reset();
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={warehouse ? `Edit ${warehouse.name}` : 'New warehouse'}
      description={
        warehouse ? undefined : 'A central store, or a site store that serves one project only.'
      }
      submitLabel={warehouse ? 'Save changes' : 'Create warehouse'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          if (warehouse) {
            await update.mutateAsync({
              warehouseId: warehouse.id,
              input: { ...values, version: warehouse.version },
            });
            toast.success('Warehouse saved');
          } else {
            const created = await create.mutateAsync(values);
            toast.success(`Warehouse ${created.code} created`);
          }
          close();
        } catch (e) {
          await handleSaveError(e, {
            editing: warehouse !== null,
            setFormError,
            applyFields: (d) => applyServerFieldErrors(form, d),
            refresh,
            fallback: 'Could not save the warehouse.',
          });
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
        <TextField
          control={form.control}
          name="code"
          label="Code"
          required
          placeholder="MAIN"
          autoComplete="off"
        />
        <TextField control={form.control} name="name" label="Name" required />
      </div>
      <ProjectSelectField
        control={form.control}
        name="projectId"
        label="Project"
        noneLabel="None (central store)"
        hint="A site store issues only to its own project"
      />
      <TextField control={form.control} name="address" label="Address" />
    </FormDialog>
  );
}
