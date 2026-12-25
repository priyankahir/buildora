'use client';

import { useState } from 'react';
import type { FieldValues, UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';
import {
  AREA_UNITS,
  BUILDING_KINDS,
  FACINGS,
  LABELS,
  UNIT_TYPES,
  buildingInputSchema,
  buildingUpdateSchema,
  bulkUnitsSchema,
  floorLabel,
  generatedUnitNumber,
  type BuildingDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { useBulkCreateUnits, useCreateBuilding, useUpdateBuilding } from './api';

const kindOptions = BUILDING_KINDS.map((v) => ({ value: v, label: LABELS.buildingKind[v] }));
export const unitTypeOptions = UNIT_TYPES.map((v) => ({ value: v, label: LABELS.unitType[v] }));
export const areaUnitOptions = AREA_UNITS.map((v) => ({ value: v, label: LABELS.areaUnit[v] }));
export const facingOptions = FACINGS.map((v) => ({ value: v, label: LABELS.facing[v] }));
const basementOptions = [0, -1, -2, -3, -4, -5].map((v) => ({
  value: String(v),
  label: v === 0 ? 'No basement' : `${-v} basement level${v === -1 ? '' : 's'}`,
}));

/**
 * Select boxes hold text; the Yup schema turns it back into a number on submit.
 * This only types the initial value so the right option shows as selected.
 */
const selectNumber = (n: number) => String(n) as unknown as number;

function useErrorHandler<T extends FieldValues>(
  form: UseFormReturn<T>,
  setFormError: (m: string | null) => void,
  fallback: string,
) {
  return (e: unknown) => {
    if (e instanceof ApiError && e.details.length > 0) {
      const rest = applyServerFieldErrors(form, e.details);
      if (rest.length > 0) setFormError(rest.join(' '));
    } else {
      setFormError(e instanceof ApiError ? e.message : fallback);
    }
  };
}

/** Add a tower/wing/block/sector; its floors are created automatically. */
export function CreateBuildingDialog({
  projectId,
  open,
  onClose,
}: {
  projectId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const create = useCreateBuilding(context.organization.id, projectId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(buildingInputSchema, {
    defaultValues: {
      name: '',
      code: '',
      kind: 'TOWER',
      lowestLevel: selectNumber(0),
      highestLevel: 10,
    },
  });
  const onError = useErrorHandler(form, setFormError, 'Could not add the building.');

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
          setFormError(null);
          form.reset();
        }
      }}
      title="Add a building"
      description="A tower, wing or block of flats — or a sector of plots / a row of villas (use 0 floors above ground for those)."
      submitLabel="Add building"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          const b = await create.mutateAsync(values);
          toast.success(
            `${b.name} added with ${b.floors.length} floor${b.floors.length === 1 ? '' : 's'}`,
          );
          onClose();
          form.reset();
        } catch (e) {
          onError(e);
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        <TextField control={form.control} name="name" label="Name" required hint="e.g. Tower A" />
        <TextField control={form.control} name="code" label="Code" required hint="e.g. A" />
      </div>
      <SelectField control={form.control} name="kind" label="Kind" options={kindOptions} required />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="highestLevel"
          label="Floors above ground"
          type="number"
          inputMode="numeric"
          required
          hint="Ground floor is added automatically"
        />
        <SelectField
          control={form.control}
          name="lowestLevel"
          label="Basements"
          options={basementOptions}
        />
      </div>
    </FormDialog>
  );
}

/** Rename a building or add floors on top (floors are never removed). */
export function EditBuildingDialog({
  building,
  onClose,
}: {
  building: BuildingDto | null;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const update = useUpdateBuilding(context.organization.id);
  const [formError, setFormError] = useState<string | null>(null);
  const top = building?.floors.at(-1)?.level ?? 0;
  const form = useYupForm(buildingUpdateSchema, {
    values: { name: building?.name ?? '', code: building?.code ?? '', highestLevel: top },
  });
  const onError = useErrorHandler(form, setFormError, 'Could not save the building.');

  return (
    <FormDialog
      open={building !== null}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
          setFormError(null);
        }
      }}
      title={`Edit ${building?.name ?? 'building'}`}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        if (!building) return;
        setFormError(null);
        try {
          await update.mutateAsync({ buildingId: building.id, input: values });
          toast.success('Building saved');
          onClose();
        } catch (e) {
          onError(e);
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        <TextField control={form.control} name="name" label="Name" required />
        <TextField control={form.control} name="code" label="Code" required />
      </div>
      <TextField
        control={form.control}
        name="highestLevel"
        label="Top floor"
        type="number"
        inputMode="numeric"
        required
        hint={`Currently ${floorLabel(top)}. Floors can be added, not removed.`}
      />
    </FormDialog>
  );
}

/** Create many units at once: N per floor, numbered 101, 102 … (G01 on the ground floor). */
export function BulkUnitsDialog({
  building,
  onClose,
}: {
  building: BuildingDto | null;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const bulk = useBulkCreateUnits(context.organization.id);
  const [formError, setFormError] = useState<string | null>(null);
  const levels = building?.floors.map((f) => f.level) ?? [0];
  const firstAbove = levels.find((l) => l >= 1) ?? levels[0] ?? 0;
  const floorOptions = (building?.floors ?? []).map((f) => ({
    value: String(f.level),
    label: f.name,
  }));
  const form = useYupForm(bulkUnitsSchema, {
    values: {
      floorFrom: selectNumber(firstAbove),
      floorTo: selectNumber(levels.at(-1) ?? 0),
      unitsPerFloor: 4,
      prefix: '',
      unitType: 'APARTMENT',
      configuration: null,
      carpetArea: null,
      builtUpArea: null,
      superBuiltUpArea: null,
      plotArea: null,
      areaUnit: 'SQFT',
      facing: null,
      notes: null,
      basePrice: '',
    },
  });
  const onError = useErrorHandler(form, setFormError, 'Could not create the units.');
  const [from, to, per, prefix] = form.watch(['floorFrom', 'floorTo', 'unitsPerFloor', 'prefix']);
  const floorsCount = Number(to) >= Number(from) ? Number(to) - Number(from) + 1 : 0;
  const total = floorsCount * (Number(per) || 0);

  return (
    <FormDialog
      open={building !== null}
      size="lg"
      onOpenChange={(next) => {
        if (!next) {
          onClose();
          setFormError(null);
        }
      }}
      title={`Add units to ${building?.name ?? ''}`}
      description="Every floor in the range gets the same number of units with the same details. You can adjust individual units afterwards."
      submitLabel={total > 0 ? `Create ${total} units` : 'Create units'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        if (!building) return;
        setFormError(null);
        try {
          const r = await bulk.mutateAsync({ buildingId: building.id, input: values });
          toast.success(`${r.created} units created`);
          onClose();
        } catch (e) {
          onError(e);
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          control={form.control}
          name="floorFrom"
          label="From floor"
          options={floorOptions}
          required
        />
        <SelectField
          control={form.control}
          name="floorTo"
          label="To floor"
          options={floorOptions}
          required
        />
        <TextField
          control={form.control}
          name="unitsPerFloor"
          label="Units per floor"
          type="number"
          inputMode="numeric"
          required
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <TextField
          control={form.control}
          name="prefix"
          label="Number prefix"
          hint="Optional, e.g. A-"
        />
        <p className="self-end pb-2 text-[13px] text-muted-foreground" aria-live="polite">
          Numbers will look like{' '}
          <span className="font-mono text-foreground">
            {generatedUnitNumber(Number(from) || 1, 1, prefix ?? '')},{' '}
            {generatedUnitNumber(Number(from) || 1, 2, prefix ?? '')} …{' '}
            {generatedUnitNumber(Number(to) || 1, Number(per) || 1, prefix ?? '')}
          </span>
        </p>
      </div>
      <UnitCommonFields form={form} />
      <TextField
        control={form.control}
        name="basePrice"
        label="Base price per unit (₹)"
        inputMode="decimal"
        required
      />
    </FormDialog>
  );
}

/** Type, configuration, areas and facing — shared by bulk and single-unit forms. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- works with any form that has these fields
export function UnitCommonFields({ form }: { form: { control: any } }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          control={form.control}
          name="unitType"
          label="Type"
          options={unitTypeOptions}
          required
        />
        <TextField
          control={form.control}
          name="configuration"
          label="Configuration"
          hint="e.g. 2BHK"
        />
        <SelectField control={form.control} name="facing" label="Facing" options={facingOptions} />
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        <TextField
          control={form.control}
          name="carpetArea"
          label="Carpet area"
          inputMode="decimal"
        />
        <TextField
          control={form.control}
          name="builtUpArea"
          label="Built-up area"
          inputMode="decimal"
        />
        <TextField
          control={form.control}
          name="superBuiltUpArea"
          label="Super built-up"
          inputMode="decimal"
        />
        <SelectField
          control={form.control}
          name="areaUnit"
          label="Area unit"
          options={areaUnitOptions}
        />
      </div>
      <TextField
        control={form.control}
        name="plotArea"
        label="Plot area (plots and villas)"
        inputMode="decimal"
      />
    </>
  );
}
