'use client';

import { CalendarRange, Pencil, Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { Controller, useFieldArray, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  BOOKING_LABELS,
  MAX_PLAN_MILESTONES,
  PLAN_TRIGGERS,
  paymentPlanInputSchema,
  percentToUnits,
  type PaymentPlanDto,
  type PaymentPlanInput,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import {
  FieldShell,
  SelectField,
  TextareaField,
  TextField,
} from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useProjects } from '@/features/projects/api';
import { useCanSomewhere } from '@/features/projects/permissions';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { useCreatePlan, usePaymentPlans, useUpdatePlan } from './api';
import { errorText } from './errors';

const triggerOptions = PLAN_TRIGGERS.map((t) => ({
  value: t,
  label: BOOKING_LABELS.planTrigger[t],
}));
const ALL_PROJECTS = 'ALL';
const TOTAL_UNITS = 1_000_000; // 100% in ten-thousandths of a percent

/** "52.5" → valid percentage text, else null (the running total ignores it). */
const PERCENT = /^\d{1,3}(\.\d{1,4})?$/;

function formValues(plan: PaymentPlanDto | null): PaymentPlanInput {
  return plan
    ? {
        name: plan.name,
        description: plan.description,
        projectId: plan.project?.id ?? null,
        isActive: plan.isActive,
        milestones: plan.milestones.map((m) => ({
          label: m.label,
          percentage: m.percentage,
          trigger: m.trigger,
          daysAfter: m.daysAfter,
        })),
      }
    : {
        name: '',
        description: null,
        projectId: null,
        isActive: true,
        milestones: [
          { label: 'Booking amount', percentage: '10', trigger: 'ON_BOOKING', daysAfter: null },
          {
            label: 'Within 30 days',
            percentage: '20',
            trigger: 'DAYS_AFTER_BOOKING',
            daysAfter: 30,
          },
          { label: 'On possession', percentage: '70', trigger: 'ON_STAGE', daysAfter: null },
        ],
      };
}

/** "100%" / "95.5% — 4.5% to go" for the running total. */
export function totalText(units: number): string {
  const pct = (units / 10_000).toFixed(4).replace(/\.?0+$/, '');
  if (units === TOTAL_UNITS) return `${pct}%`;
  const diff = Math.abs(TOTAL_UNITS - units) / 10_000;
  const diffText = diff.toFixed(4).replace(/\.?0+$/, '');
  return units < TOTAL_UNITS ? `${pct}% — ${diffText}% to go` : `${pct}% — ${diffText}% too much`;
}

export function PlanFormDialog({
  open,
  plan,
  onClose,
}: {
  open: boolean;
  plan: PaymentPlanDto | null;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreatePlan(orgId);
  const update = useUpdatePlan(orgId);
  const projects = useProjects(orgId);
  const projectFieldId = useId();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(paymentPlanInputSchema, { values: formValues(plan) });
  const milestones = useFieldArray({ control: form.control, name: 'milestones' });
  const rows = useWatch({ control: form.control, name: 'milestones' });
  const total = (rows ?? []).reduce(
    (sum, r) =>
      sum + (PERCENT.test((r?.percentage ?? '').trim()) ? percentToUnits(r.percentage.trim()) : 0),
    0,
  );
  // Plans for every project need the permission organization-wide.
  const canAllProjects = context.permissions.includes('payment_plan.manage');
  const totalError =
    form.formState.errors.milestones?.root?.message ?? form.formState.errors.milestones?.message;

  const close = () => {
    onClose();
    setFormError(null);
    form.reset();
  };

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={plan ? `Edit ${plan.name}` : 'New payment plan'}
      description="Instalments as a share of the price. Bookings copy the plan when they are confirmed, so editing it never changes existing bookings."
      submitLabel={plan ? 'Save plan' : 'Create plan'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          if (plan) {
            await update.mutateAsync({
              planId: plan.id,
              input: { ...values, version: plan.version },
            });
            toast.success('Payment plan saved');
          } else {
            await create.mutateAsync(values);
            toast.success('Payment plan created');
          }
          close();
        } catch (e) {
          if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
            setFormError('Someone else changed this plan meanwhile. Close and open it again.');
          } else {
            setFormError(errorText(e, 'Could not save the payment plan.'));
          }
        }
      })}
    >
      <TextField control={form.control} name="name" label="Name" required />
      <TextareaField control={form.control} name="description" label="Description" rows={2} />
      <Controller
        control={form.control}
        name="projectId"
        render={({ field, fieldState }) => (
          <FieldShell
            id={projectFieldId}
            label="Used in"
            error={fieldState.error?.message}
            hint={canAllProjects ? undefined : 'You can create plans only for your projects.'}
          >
            <Select
              value={field.value ?? ALL_PROJECTS}
              onValueChange={(v) => {
                field.onChange(v === ALL_PROJECTS ? null : v);
              }}
            >
              <SelectTrigger id={projectFieldId} className="w-full" onBlur={field.onBlur}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_PROJECTS} disabled={!canAllProjects}>
                  All projects
                </SelectItem>
                {(projects.data?.data ?? []).map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldShell>
        )}
      />
      <Controller
        control={form.control}
        name="isActive"
        render={({ field }) => (
          <label className="inline-flex items-center gap-2 text-[13px]">
            <Checkbox
              checked={field.value}
              onCheckedChange={(v) => {
                field.onChange(v === true);
              }}
            />
            In use (offered when confirming bookings)
          </label>
        )}
      />

      <fieldset className="grid gap-3">
        <legend className="mb-2 text-[13px] font-medium">Instalments</legend>
        {milestones.fields.map((f, i) => {
          const trigger = rows?.[i]?.trigger;
          return (
            <div
              key={f.id}
              className="grid items-start gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,2fr)_6rem_minmax(0,1.5fr)_6rem_auto]"
            >
              <TextField
                control={form.control}
                name={`milestones.${i}.label`}
                label="Instalment"
                required
              />
              <TextField
                control={form.control}
                name={`milestones.${i}.percentage`}
                label="Share %"
                inputMode="decimal"
                required
              />
              <SelectField
                control={form.control}
                name={`milestones.${i}.trigger`}
                label="Due"
                options={triggerOptions}
              />
              {trigger === 'DAYS_AFTER_BOOKING' ? (
                <TextField
                  control={form.control}
                  name={`milestones.${i}.daysAfter`}
                  label="Days"
                  type="number"
                  inputMode="numeric"
                  required
                />
              ) : (
                <span aria-hidden className="hidden sm:block" />
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="sm:mt-6"
                aria-label={`Remove instalment ${String(i + 1)}`}
                disabled={milestones.fields.length <= 1}
                onClick={() => {
                  milestones.remove(i);
                }}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          );
        })}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={milestones.fields.length >= MAX_PLAN_MILESTONES}
            onClick={() => {
              milestones.append({
                label: '',
                percentage: '',
                trigger: 'ON_STAGE',
                daysAfter: null,
              });
            }}
          >
            <Plus aria-hidden /> Add instalment
          </Button>
          <p
            role="status"
            className={cn(
              'rounded-md px-2.5 py-1 text-[13px] font-medium tabular-nums',
              total === TOTAL_UNITS
                ? 'bg-success-soft text-success-text'
                : 'bg-warning-soft text-warning-text',
            )}
          >
            Total {totalText(total)}
          </p>
        </div>
        {totalError ? <p className="text-xs text-danger-text">{totalError}</p> : null}
      </fieldset>
    </FormDialog>
  );
}

/** Settings → Payment plans: templates used when confirming bookings. */
export function PaymentPlansSettings() {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const canManage = useCanSomewhere('payment_plan.manage');
  const plans = usePaymentPlans(orgId, { includeInactive: true }, canManage);
  const [editing, setEditing] = useState<PaymentPlanDto | null>(null);
  const [creating, setCreating] = useState(false);

  if (!canManage) {
    return (
      <EmptyState
        icon={CalendarRange}
        title="No access to payment plans"
        description="Ask an administrator for the “Manage payment plan templates” permission."
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payment plans"
        description="How buyers pay: instalments as a share of the price, due on booking, after a number of days, or at a construction stage."
        actions={
          <Button
            onClick={() => {
              setCreating(true);
            }}
          >
            <Plus aria-hidden /> New plan
          </Button>
        }
      />
      {plans.isPending ? (
        <TableSkeleton rows={3} columns={3} />
      ) : plans.isError ? (
        <ErrorState
          message={errorText(plans.error, 'Could not load payment plans.')}
          onRetry={() => void plans.refetch()}
        />
      ) : plans.data.length === 0 ? (
        <EmptyState
          icon={CalendarRange}
          title="No payment plans yet"
          description="Create at least one plan before confirming bookings."
          action={
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              <Plus aria-hidden /> New plan
            </Button>
          }
        />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {plans.data.map((p) => (
            <li key={p.id} className="rounded-lg border bg-card">
              <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-medium">{p.name}</h2>
                  <p className="text-[13px] text-muted-foreground">
                    {p.project ? p.project.name : 'All projects'} · used by {String(p.bookingCount)}{' '}
                    {p.bookingCount === 1 ? 'booking' : 'bookings'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {p.isActive ? null : (
                    <StatusBadge status="INACTIVE" label="Not in use" tone="neutral" />
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Edit ${p.name}`}
                    onClick={() => {
                      setEditing(p);
                    }}
                  >
                    <Pencil aria-hidden />
                  </Button>
                </div>
              </div>
              <ol className="divide-y text-[13px]">
                {p.milestones.map((m) => (
                  <li key={m.id} className="flex justify-between gap-3 px-4 py-1.5">
                    <span>
                      {m.label}
                      <span className="text-muted-foreground">
                        {' · '}
                        {m.trigger === 'DAYS_AFTER_BOOKING'
                          ? `${String(m.daysAfter ?? 0)} days after booking`
                          : BOOKING_LABELS.planTrigger[m.trigger]}
                      </span>
                    </span>
                    <span className="tabular-nums">{m.percentage}%</span>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ul>
      )}
      <PlanFormDialog
        open={creating}
        plan={null}
        onClose={() => {
          setCreating(false);
        }}
      />
      <PlanFormDialog
        key={editing?.id ?? 'none'}
        open={editing !== null}
        plan={editing}
        onClose={() => {
          setEditing(null);
        }}
      />
    </div>
  );
}
