'use client';

import { Handshake, Loader2, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useFieldArray } from 'react-hook-form';
import { toast } from 'sonner';
import {
  BOOKING_CONTROLLED_STATUSES,
  CHARGE_TYPES,
  LABELS,
  floorLabel,
  unitCreateSchema,
  unitPricingSchema,
  unitUpdateSchema,
  type BuildingDto,
  type ManualUnitStatus,
  type UnitDto,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DetailList, DetailsDrawer } from '@/components/shared/details-drawer';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextareaField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { ErrorState } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useBookingsOf } from '@/features/bookings/api';
import { HoldUnitDialog } from '@/features/bookings/hold-unit-dialog';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatArea, formatMoney } from '@/lib/format';
import {
  useCreateUnit,
  useDeleteUnit,
  useUnit,
  useUnitPricing,
  useUnitStatus,
  useUpdateUnit,
} from './api';
import { UnitCommonFields } from './building-dialogs';
import { useCanInProject } from './permissions';

const chargeOptions = CHARGE_TYPES.map((v) => ({ value: v, label: LABELS.chargeType[v] }));

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback;
}

/** Add one unit by hand (bulk creation covers whole floors). */
export function CreateUnitDialog({
  building,
  onClose,
}: {
  building: BuildingDto | null;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const create = useCreateUnit(context.organization.id);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(unitCreateSchema, {
    values: {
      buildingId: building?.id ?? '',
      floorId: building?.floors.find((f) => f.level >= 1)?.id ?? building?.floors[0]?.id ?? '',
      unitNumber: '',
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
  const floorOptions = (building?.floors ?? []).map((f) => ({ value: f.id, label: f.name }));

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
      title={`Add a unit to ${building?.name ?? ''}`}
      submitLabel="Add unit"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          const u = await create.mutateAsync(values);
          toast.success(`Unit ${u.unitNumber} added`);
          onClose();
        } catch (e) {
          if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else setFormError(errorText(e, 'Could not add the unit.'));
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          control={form.control}
          name="floorId"
          label="Floor"
          options={floorOptions}
          required
        />
        <TextField control={form.control} name="unitNumber" label="Unit number" required />
      </div>
      <UnitCommonFields form={form} />
      <TextField
        control={form.control}
        name="basePrice"
        label="Base price (₹)"
        inputMode="decimal"
        required
      />
    </FormDialog>
  );
}

function EditDetailsDialog({ unit, onClose }: { unit: UnitDto | null; onClose: () => void }) {
  const { context } = useWorkspace();
  const update = useUpdateUnit(context.organization.id);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(unitUpdateSchema, {
    values: {
      unitNumber: unit?.unitNumber ?? '',
      unitType: unit?.unitType ?? 'APARTMENT',
      configuration: unit?.configuration ?? null,
      carpetArea: unit?.carpetArea ?? null,
      builtUpArea: unit?.builtUpArea ?? null,
      superBuiltUpArea: unit?.superBuiltUpArea ?? null,
      plotArea: unit?.plotArea ?? null,
      areaUnit: unit?.areaUnit ?? 'SQFT',
      facing: unit?.facing ?? null,
      notes: unit?.notes ?? null,
      version: unit?.version ?? 1,
    },
  });
  return (
    <FormDialog
      open={unit !== null}
      size="lg"
      onOpenChange={(next) => {
        if (!next) {
          onClose();
          setFormError(null);
        }
      }}
      title={`Edit unit ${unit?.unitNumber ?? ''}`}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        if (!unit) return;
        setFormError(null);
        try {
          await update.mutateAsync({ unitId: unit.id, input: values });
          toast.success('Unit saved');
          onClose();
        } catch (e) {
          if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else setFormError(errorText(e, 'Could not save the unit.'));
        }
      })}
    >
      <TextField control={form.control} name="unitNumber" label="Unit number" required />
      <UnitCommonFields form={form} />
      <TextareaField control={form.control} name="notes" label="Notes" />
    </FormDialog>
  );
}

function PricingDialog({ unit, onClose }: { unit: UnitDto | null; onClose: () => void }) {
  const { context } = useWorkspace();
  const pricing = useUnitPricing(context.organization.id);
  const canSeeInternal = useCanInProject(unit?.projectId ?? '', 'property.pricing.view');
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(unitPricingSchema, {
    values: {
      basePrice: unit?.basePrice ?? '',
      baseGstRate: unit?.baseGstRate ?? '0',
      floorPrice: unit?.floorPrice ?? null,
      charges: (unit?.charges ?? []).map((c) => ({
        chargeType: c.chargeType,
        label: c.label,
        amount: c.amount,
        gstRate: c.gstRate,
      })),
      version: unit?.version ?? 1,
    },
  });
  const charges = useFieldArray({ control: form.control, name: 'charges' });
  const watched = form.watch(['basePrice', 'charges']);
  const total = [watched[0], ...(watched[1] ?? []).map((c) => c.amount)]
    .map((v) => Number(String(v ?? '').replace(/,/g, '')) || 0)
    .reduce((a, b) => a + b, 0);

  return (
    <FormDialog
      open={unit !== null}
      size="lg"
      onOpenChange={(next) => {
        if (!next) {
          onClose();
          setFormError(null);
        }
      }}
      title={`Price of unit ${unit?.unitNumber ?? ''}`}
      description="List price = base price + extra charges (before GST). Bookings keep the price they were made at."
      submitLabel="Save price"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        if (!unit) return;
        setFormError(null);
        try {
          await pricing.mutateAsync({
            unitId: unit.id,
            // Without the internal-pricing permission the floor price is not shown, so keep it.
            input: canSeeInternal ? values : { ...values, floorPrice: unit.floorPrice },
          });
          toast.success('Price saved');
          onClose();
        } catch (e) {
          if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else setFormError(errorText(e, 'Could not save the price.'));
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField
          control={form.control}
          name="basePrice"
          label="Base price (₹)"
          inputMode="decimal"
          required
        />
        <TextField
          control={form.control}
          name="baseGstRate"
          label="GST on base (%)"
          inputMode="decimal"
        />
        {canSeeInternal ? (
          <TextField
            control={form.control}
            name="floorPrice"
            label="Floor price (internal)"
            inputMode="decimal"
            hint="Lowest acceptable price"
          />
        ) : null}
      </div>
      <fieldset className="space-y-3">
        <legend className="text-[13px] font-medium">Extra charges</legend>
        {charges.fields.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">No extra charges.</p>
        ) : null}
        {charges.fields.map((field, i) => (
          <div
            key={field.id}
            className="grid gap-3 rounded-md border p-3 sm:grid-cols-[10rem_1fr_8rem_5rem_auto] sm:items-end sm:border-0 sm:p-0"
          >
            <SelectField
              control={form.control}
              name={`charges.${i}.chargeType`}
              label="Type"
              options={chargeOptions}
            />
            <TextField control={form.control} name={`charges.${i}.label`} label="Label" required />
            <TextField
              control={form.control}
              name={`charges.${i}.amount`}
              label="Amount (₹)"
              inputMode="decimal"
              required
            />
            <TextField
              control={form.control}
              name={`charges.${i}.gstRate`}
              label="GST %"
              inputMode="decimal"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove charge ${i + 1}`}
              onClick={() => charges.remove(i)}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={charges.fields.length >= 20}
          onClick={() =>
            charges.append({
              chargeType: 'FLOOR_RISE',
              label: 'Floor rise',
              amount: '',
              gstRate: '0',
            })
          }
        >
          <Plus aria-hidden /> Add charge
        </Button>
      </fieldset>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-[13px]">
        List price:{' '}
        <span className="font-semibold tabular-nums">{formatMoney(total.toFixed(2))}</span>
      </p>
    </FormDialog>
  );
}

const STATUS_ACTIONS: { status: ManualUnitStatus; label: string }[] = [
  { status: 'AVAILABLE', label: 'Make available' },
  { status: 'BLOCKED', label: 'Block (management hold)' },
  { status: 'NOT_FOR_SALE', label: 'Mark not for sale' },
];

/** Side panel with a unit's details, price and availability actions. */
export function UnitDrawer({
  projectId,
  unitId,
  archived,
  onClose,
}: {
  projectId: string;
  unitId: string | null;
  archived: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const unit = useUnit(orgId, projectId, unitId);
  const setStatus = useUnitStatus(orgId);
  const remove = useDeleteUnit(orgId);
  const canEdit = useCanInProject(projectId, 'property.edit') && !archived;
  const canBlock = useCanInProject(projectId, 'property.block') && !archived;
  const canPrice = useCanInProject(projectId, 'property.pricing.edit') && !archived;
  const canDelete = useCanInProject(projectId, 'property.delete') && !archived;
  const canHold = useCanInProject(projectId, 'booking.hold') && !archived;
  const canSeeBookings = useCanInProject(projectId, 'booking.view');
  const router = useRouter();
  const [holding, setHolding] = useState(false);
  const [editing, setEditing] = useState<UnitDto | null>(null);
  const [pricingOpen, setPricingOpen] = useState<UnitDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState('');

  const u = unit.data;
  const reserved = u
    ? (BOOKING_CONTROLLED_STATUSES as readonly string[]).includes(u.status)
    : false;
  const areaUnit = u ? LABELS.areaUnit[u.areaUnit] : '';
  // The unit's live booking (held … registered), to open it from here.
  const bookings = useBookingsOf(
    orgId,
    { unitId: u?.id },
    Boolean(u) && reserved && canSeeBookings,
  );
  const liveBooking = bookings.data?.data.find((b) =>
    ['ON_HOLD', 'PENDING_APPROVAL', 'CONFIRMED', 'AGREEMENT_SIGNED', 'REGISTERED'].includes(
      b.status,
    ),
  );

  const changeStatus = (status: ManualUnitStatus) => {
    if (!u) return;
    setStatus.mutate(
      { unitId: u.id, input: { status, reason: reason.trim() || null, version: u.version } },
      {
        onSuccess: () => {
          toast.success('Availability updated');
          setReason('');
        },
        onError: (e) => toast.error(errorText(e, 'Could not change availability.')),
      },
    );
  };

  return (
    <>
      <DetailsDrawer
        open={unitId !== null}
        onOpenChange={(open) => {
          if (!open) {
            setReason(''); // a reason typed for this unit must not carry over to the next
            onClose();
          }
        }}
        title={u ? `Unit ${u.unitNumber}` : 'Unit'}
        description={u ? `${u.buildingName} · ${floorLabel(u.floorLevel)} floor` : undefined}
        footer={
          u && !reserved && (canEdit || canPrice || canDelete) ? (
            <div className="flex w-full flex-wrap gap-2">
              {canEdit ? (
                <Button variant="outline" size="sm" onClick={() => setEditing(u)}>
                  Edit details
                </Button>
              ) : null}
              {canPrice ? (
                <Button variant="outline" size="sm" onClick={() => setPricingOpen(u)}>
                  Edit price
                </Button>
              ) : null}
              {canDelete ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto text-danger-text"
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 aria-hidden /> Delete
                </Button>
              ) : null}
            </div>
          ) : undefined
        }
      >
        {unit.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-40" />
          </div>
        ) : unit.isError || !u ? (
          <ErrorState
            message={errorText(unit.error, 'Could not load this unit.')}
            onRetry={() => void unit.refetch()}
          />
        ) : (
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-3">
              <StatusBadge status={u.status} />
              <p className="text-right">
                <span className="block text-xs text-muted-foreground">List price</span>
                <span className="text-lg font-semibold tabular-nums">
                  {formatMoney(u.listPrice)}
                </span>
              </p>
            </div>
            {u.statusReason ? (
              <p className="rounded-md bg-muted/60 px-3 py-2 text-[13px]">
                Reason: {u.statusReason}
              </p>
            ) : null}

            <DetailList
              items={[
                { label: 'Type', value: LABELS.unitType[u.unitType] },
                { label: 'Configuration', value: u.configuration ?? '—' },
                { label: 'Facing', value: u.facing ? LABELS.facing[u.facing] : '—' },
                { label: 'Carpet area', value: formatArea(u.carpetArea, areaUnit) },
                { label: 'Built-up area', value: formatArea(u.builtUpArea, areaUnit) },
                { label: 'Super built-up', value: formatArea(u.superBuiltUpArea, areaUnit) },
                ...(u.plotArea
                  ? [{ label: 'Plot area', value: formatArea(u.plotArea, areaUnit) }]
                  : []),
              ]}
            />

            <section className="space-y-2">
              <h3 className="text-[13px] font-semibold">Price breakdown</h3>
              <ul className="divide-y rounded-md border text-[13px]">
                <li className="flex justify-between gap-3 px-3 py-2">
                  <span>
                    Base price{Number(u.baseGstRate) > 0 ? ` (GST ${u.baseGstRate}%)` : ''}
                  </span>
                  <span className="tabular-nums">{formatMoney(u.basePrice)}</span>
                </li>
                {u.charges.map((c) => (
                  <li key={c.id} className="flex justify-between gap-3 px-3 py-2">
                    <span>
                      {c.label}
                      {Number(c.gstRate) > 0 ? ` (GST ${c.gstRate}%)` : ''}
                    </span>
                    <span className="tabular-nums">{formatMoney(c.amount)}</span>
                  </li>
                ))}
                <li className="flex justify-between gap-3 bg-muted/40 px-3 py-2 font-semibold">
                  <span>List price (before GST)</span>
                  <span className="tabular-nums">{formatMoney(u.listPrice)}</span>
                </li>
                {u.floorPrice ? (
                  <li className="flex justify-between gap-3 px-3 py-2 text-muted-foreground">
                    <span>Floor price (internal)</span>
                    <span className="tabular-nums">{formatMoney(u.floorPrice)}</span>
                  </li>
                ) : null}
              </ul>
            </section>

            {u.status === 'AVAILABLE' && canHold ? (
              <Button
                className="w-full"
                onClick={() => {
                  setHolding(true);
                }}
              >
                <Handshake aria-hidden /> Hold for a customer
              </Button>
            ) : null}
            {reserved && liveBooking ? (
              <Button asChild variant="outline" className="w-full">
                <Link
                  href={workspaceHref(context.organization.slug, `/bookings/${liveBooking.id}`)}
                >
                  <Handshake aria-hidden /> Open booking {liveBooking.bookingNumber}
                </Link>
              </Button>
            ) : null}

            {reserved ? (
              <p className="rounded-md bg-info-soft px-3 py-2 text-[13px] text-info-text">
                This unit is part of a booking. Its details, price and availability change only
                through the booking.
              </p>
            ) : canEdit || canBlock ? (
              <section className="space-y-2">
                <h3 className="text-[13px] font-semibold">Availability</h3>
                <Textarea
                  aria-label="Reason (optional)"
                  placeholder="Reason (optional), e.g. management quota"
                  value={reason}
                  maxLength={300}
                  onChange={(e) => setReason(e.target.value)}
                  className="min-h-16"
                />
                <div className="flex flex-wrap gap-2">
                  {STATUS_ACTIONS.filter((a) => a.status !== u.status)
                    .filter((a) =>
                      a.status === 'BLOCKED' || u.status === 'BLOCKED' ? canBlock : canEdit,
                    )
                    .map((a) => (
                      <Button
                        key={a.status}
                        variant="outline"
                        size="sm"
                        disabled={setStatus.isPending}
                        onClick={() => changeStatus(a.status)}
                      >
                        {setStatus.isPending ? (
                          <Loader2 className="animate-spin" aria-hidden />
                        ) : null}
                        {a.label}
                      </Button>
                    ))}
                </div>
              </section>
            ) : null}

            {u.notes ? (
              <section className="space-y-1">
                <h3 className="text-[13px] font-semibold">Notes</h3>
                <p className="text-[13px] whitespace-pre-wrap text-muted-foreground">{u.notes}</p>
              </section>
            ) : null}
          </div>
        )}
      </DetailsDrawer>

      {u && canHold ? (
        <HoldUnitDialog
          unit={u}
          open={holding}
          onClose={() => {
            setHolding(false);
          }}
          onHeld={(booking) => {
            onClose();
            router.push(workspaceHref(context.organization.slug, `/bookings/${booking.id}`));
          }}
        />
      ) : null}
      <EditDetailsDialog unit={editing} onClose={() => setEditing(null)} />
      <PricingDialog unit={pricingOpen} onClose={() => setPricingOpen(null)} />
      <ConfirmationDialog
        open={deleting}
        onOpenChange={setDeleting}
        tone="danger"
        title={`Delete unit ${u?.unitNumber ?? ''}?`}
        description="Only units that were never booked can be deleted. Its number becomes free again."
        confirmLabel="Delete unit"
        onConfirm={async () => {
          if (!u) return;
          try {
            await remove.mutateAsync(u.id);
            toast.success('Unit deleted');
            onClose();
          } catch (e) {
            toast.error(errorText(e, 'Could not delete the unit.'));
            throw e;
          }
        }}
      />
    </>
  );
}
