'use client';

import { ArrowRight, GitPullRequestArrow, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useFieldArray, useWatch, type Control } from 'react-hook-form';
import { toast } from 'sonner';
import {
  APPROVAL_ENTITY_TYPES,
  APPROVAL_LABELS,
  MAX_APPROVAL_STEPS,
  approvalRuleInputSchema,
  type ApprovalEntityType,
  type ApprovalRuleDto,
  type ApprovalRuleInput,
} from '@buildora/shared';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { errorText, isStaleWrite } from '@/features/customers/errors';
import { useRoles } from '@/features/organizations/api';
import { ProjectSelectField } from '@/features/stock/catalog-dialogs';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';
import {
  useApprovalRules,
  useArchiveApprovalRule,
  useCreateApprovalRule,
  useUpdateApprovalRule,
} from './api';

const EMPTY: ApprovalRuleDto[] = [];

/** What happens without a matching rule (APPROVAL_DEFAULT_PERMISSION in shared). */
const DEFAULT_TEXT: Record<ApprovalEntityType, string> = {
  STOCK_ADJUSTMENT: 'one person with “Approve stock adjustments”',
  PURCHASE_REQUEST: 'one person with “Approve purchase requests”',
  PURCHASE_ORDER: 'one person with “Approve purchase orders”',
  VENDOR_BILL: 'one person with “Approve vendor bills”',
  VENDOR_PAYMENT: 'one person with “Approve vendor payments”',
  EXPENSE_CLAIM: 'one person with “Approve expenses”',
};

const typeOptions = APPROVAL_ENTITY_TYPES.map((t) => ({
  value: t,
  label: APPROVAL_LABELS.entityType[t],
}));

const ruleValues = (rule: ApprovalRuleDto | null): ApprovalRuleInput => ({
  name: rule?.name ?? '',
  entityType: rule?.entityType ?? 'STOCK_ADJUSTMENT',
  minAmount: rule ? rule.minAmount : '0',
  projectId: rule?.project?.id ?? null,
  steps: rule ? rule.steps.map((s) => ({ roleId: s.role.id })) : [{ roleId: '' }],
});

/** One step's role; warns when members of that role could never decide. */
function StepRoleField({
  control,
  index,
  options,
  loading,
  cannotAct,
}: {
  control: Control<ApprovalRuleInput>;
  index: number;
  options: { value: string; label: string }[];
  loading: boolean;
  cannotAct: ReadonlySet<string>;
}) {
  const name = `steps.${index}.roleId` as const;
  const roleId = useWatch({ control, name });
  return (
    <SelectField
      control={control}
      name={name}
      label={`Step ${String(index + 1)}: role`}
      required
      options={options}
      placeholder={loading ? 'Loading…' : 'Select…'}
      hint={
        roleId && cannotAct.has(roleId)
          ? 'This role lacks “Act on approval requests”, so its members cannot decide.'
          : 'Anyone holding this role (for the document’s project or organization-wide)'
      }
    />
  );
}

function RuleDialog({
  rule,
  open,
  onClose,
}: {
  /** null = a new rule. */
  rule: ApprovalRuleDto | null;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const roles = useRoles(orgId);
  const create = useCreateApprovalRule(orgId);
  const update = useUpdateApprovalRule(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(approvalRuleInputSchema, { values: ruleValues(rule) });
  const steps = useFieldArray({ control: form.control, name: 'steps' });
  const roleList = roles.data ?? [];
  const roleOptions = roleList.map((r) => ({ value: r.id, label: r.name }));
  const cannotAct = new Set(
    roleList.filter((r) => !r.permissions.includes('approval.act')).map((r) => r.id),
  );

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
      title={rule ? `Edit “${rule.name}”` : 'Add an approval rule'}
      description="Documents of this type and value go through these steps in order. Requests already waiting keep the steps they started with."
      submitLabel={rule ? 'Save' : 'Add rule'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          if (rule) {
            await update.mutateAsync({
              ruleId: rule.id,
              input: { ...values, version: rule.version },
            });
            toast.success('Rule saved');
          } else {
            await create.mutateAsync(values);
            toast.success(`“${values.name}” added`);
          }
          close();
        } catch (e) {
          if (isStaleWrite(e)) {
            setFormError('Someone else changed this rule meanwhile. Close and open it again.');
          } else if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(errorText(e, 'Could not save the rule.'));
          }
        }
      })}
    >
      <TextField
        control={form.control}
        name="name"
        label="Name"
        required
        autoComplete="off"
        placeholder="e.g. Large adjustments"
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          control={form.control}
          name="entityType"
          label="Document type"
          required
          options={typeOptions}
        />
        <TextField
          control={form.control}
          name="minAmount"
          label="From amount (₹)"
          inputMode="decimal"
          autoComplete="off"
          hint="Applies to documents worth this or more; 0 = any amount"
        />
      </div>
      <ProjectSelectField
        control={form.control}
        name="projectId"
        label="Project"
        noneLabel="All projects"
        hint="A rule for one project is used before an all-projects rule"
      />
      <fieldset className="space-y-3">
        <legend className="text-[13px] font-medium">Approval steps, in order</legend>
        {steps.fields.map((step, i) => {
          return (
            <div key={step.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
              <StepRoleField
                control={form.control}
                index={i}
                options={roleOptions}
                loading={roles.isPending}
                cannotAct={cannotAct}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="mt-6"
                disabled={steps.fields.length === 1}
                aria-label={`Remove step ${String(i + 1)}`}
                onClick={() => {
                  steps.remove(i);
                }}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          );
        })}
        {steps.fields.length < MAX_APPROVAL_STEPS ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              steps.append({ roleId: '' });
            }}
          >
            <Plus aria-hidden /> Add step
          </Button>
        ) : null}
        <p className="text-[12px] text-muted-foreground">
          The requester never approves their own request, and one person approves at most one step.
        </p>
      </fieldset>
    </FormDialog>
  );
}

function RuleRow({
  rule,
  canManage,
  onEdit,
  onArchive,
}: {
  rule: ApprovalRuleDto;
  canManage: boolean;
  onEdit: () => void;
  onArchive: () => void;
}) {
  const amount =
    Number(rule.minAmount) === 0 ? 'Any amount' : `From ${formatMoney(rule.minAmount)}`;
  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="font-medium">{rule.name}</p>
        <p className="text-[13px] text-muted-foreground">
          {amount} · {rule.project?.name ?? 'All projects'}
        </p>
        <ol
          aria-label={`Steps of ${rule.name}`}
          className="mt-2 flex flex-wrap items-center gap-1.5 text-[13px]"
        >
          {rule.steps.map((s, i) => (
            <li key={s.stepNo} className="flex items-center gap-1.5">
              {i > 0 ? <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" /> : null}
              <span className="rounded-md bg-muted px-2 py-0.5">
                <span className="sr-only">Step {s.stepNo}: </span>
                {s.role.name}
              </span>
            </li>
          ))}
        </ol>
      </div>
      {canManage ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`Actions for ${rule.name}`}>
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onEdit}>Edit</DropdownMenuItem>
            <DropdownMenuItem onSelect={onArchive}>Archive</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </li>
  );
}

/** Settings → Approval rules: who approves which documents, by amount and project. */
export function ApprovalRulesSettings() {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const canManage = useCan('org.settings.manage');
  const rules = useApprovalRules(orgId);
  const archive = useArchiveApprovalRule(orgId);
  const [dialog, setDialog] = useState<{ rule: ApprovalRuleDto | null } | null>(null);
  const [archiving, setArchiving] = useState<ApprovalRuleDto | null>(null);
  const list = rules.data ?? EMPTY;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Approval rules"
        description="Choose who approves documents, step by step. Without a matching rule a document needs one person with the matching approve permission."
        actions={
          canManage ? (
            <Button
              onClick={() => {
                setDialog({ rule: null });
              }}
            >
              <Plus aria-hidden /> Add rule
            </Button>
          ) : null
        }
      />
      {rules.isPending ? (
        <div className="space-y-3" aria-label="Loading rules">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : rules.isError ? (
        <ErrorState
          message={errorText(rules.error, 'Could not load the rules.')}
          onRetry={() => void rules.refetch()}
        />
      ) : (
        <div className="space-y-6">
          {APPROVAL_ENTITY_TYPES.map((type) => {
            const ofType = list
              .filter((r) => r.entityType === type)
              .sort(
                (a, b) =>
                  (a.project?.name ?? '').localeCompare(b.project?.name ?? '', 'en-IN') ||
                  Number(a.minAmount) - Number(b.minAmount),
              );
            return (
              <section key={type} aria-labelledby={`rules-${type}`} className="rounded-xl border">
                <header className="border-b px-4 py-3">
                  <h2 id={`rules-${type}`} className="font-medium">
                    {APPROVAL_LABELS.entityType[type]}
                  </h2>
                  <p className="text-[13px] text-muted-foreground">
                    Otherwise: {DEFAULT_TEXT[type]}.
                  </p>
                </header>
                {ofType.length === 0 ? (
                  <EmptyState
                    icon={GitPullRequestArrow}
                    title="No rules"
                    description="The default above applies to every document of this type."
                    className="py-8"
                  />
                ) : (
                  <ul className="divide-y">
                    {ofType.map((rule) => (
                      <RuleRow
                        key={rule.id}
                        rule={rule}
                        canManage={canManage}
                        onEdit={() => {
                          setDialog({ rule });
                        }}
                        onArchive={() => {
                          setArchiving(rule);
                        }}
                      />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
      <RuleDialog
        key={dialog?.rule?.id ?? 'new'}
        rule={dialog?.rule ?? null}
        open={dialog !== null}
        onClose={() => {
          setDialog(null);
        }}
      />
      <ConfirmationDialog
        open={archiving !== null}
        onOpenChange={(next) => {
          if (!next) setArchiving(null);
        }}
        title={`Archive “${archiving?.name ?? ''}”?`}
        description="New documents stop using it. Requests already waiting keep their steps."
        confirmLabel="Archive"
        onConfirm={async () => {
          if (!archiving) return;
          try {
            await archive.mutateAsync(archiving.id);
            toast.success(`“${archiving.name}” archived`);
          } catch (e) {
            toast.error(errorText(e, 'Could not archive the rule.'));
            throw e;
          }
        }}
      />
    </div>
  );
}
