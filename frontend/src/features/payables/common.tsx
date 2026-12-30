'use client';

import Link from 'next/link';
import { useId } from 'react';
import { Controller, type Control, type FieldPath, type FieldValues } from 'react-hook-form';
import {
  PAYABLES_LABELS,
  TDS_SECTIONS,
  type BillStatus,
  type ExpenseClaimStatus,
  type JournalRefDto,
  type VendorPaymentStatus,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { FieldShell, TextField } from '@/components/shared/form/form-fields';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';

export const none = <span className="font-normal text-muted-foreground">—</span>;
export const moneyCell = (value: string) => (
  <span className="tabular whitespace-nowrap">{formatMoney(value)}</span>
);
/** A calendar date (YYYY-MM-DD), shown without any time-zone shift. */
export const day = (d: string | null | undefined) =>
  formatDate(d ? `${d}T00:00:00Z` : null, { timeZone: 'UTC' });

/** The ledger entry a document posted; a link for those who may open journals. */
export function JournalLink({ journal }: { journal: JournalRefDto | null }) {
  const { context } = useWorkspace();
  const canView = useCan('finance.journal.view');
  if (!journal) return none;
  const label = journal.entryNumber ?? 'Journal entry';
  if (!canView) return <span className="font-mono text-[13px]">{label}</span>;
  return (
    <Link
      href={workspaceHref(context.organization.slug, `/finance/journals/${journal.id}`)}
      className="font-mono text-[13px] font-medium text-primary hover:underline"
    >
      {label}
    </Link>
  );
}

const BILL_TONES: Record<BillStatus, StatusTone> = {
  PENDING_APPROVAL: 'warning',
  POSTED: 'info',
  PARTIALLY_PAID: 'warning',
  PAID: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};
const PAYMENT_TONES: Record<VendorPaymentStatus, StatusTone> = {
  PENDING_APPROVAL: 'warning',
  APPROVED: 'info',
  PAID: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
  REVERSED: 'neutral',
};
const CLAIM_TONES: Record<ExpenseClaimStatus, StatusTone> = {
  PENDING_APPROVAL: 'warning',
  APPROVED: 'info',
  REIMBURSED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};

export function BillStatusBadge({ status }: { status: BillStatus }) {
  return (
    <StatusBadge
      status={status}
      label={PAYABLES_LABELS.billStatus[status]}
      tone={BILL_TONES[status]}
    />
  );
}

export function VendorPaymentStatusBadge({ status }: { status: VendorPaymentStatus }) {
  return (
    <StatusBadge
      status={status}
      label={PAYABLES_LABELS.paymentStatus[status]}
      tone={PAYMENT_TONES[status]}
    />
  );
}

export function ClaimStatusBadge({ status }: { status: ExpenseClaimStatus }) {
  return (
    <StatusBadge
      status={status}
      label={PAYABLES_LABELS.claimStatus[status]}
      tone={CLAIM_TONES[status]}
    />
  );
}

const NO_TDS = 'NONE';

/** TDS section (or none) and rate. The section select maps "No TDS" to null. */
export function TdsFields<T extends FieldValues>({ control }: { control: Control<T> }) {
  const id = useId();
  return (
    <>
      <Controller
        control={control}
        name={'tdsSection' as FieldPath<T>}
        render={({ field, fieldState }) => (
          <FieldShell id={id} label="TDS" error={fieldState.error?.message}>
            <Select
              value={(field.value as string | null) ?? NO_TDS}
              onValueChange={(next) => {
                field.onChange(next === NO_TDS ? null : next);
              }}
            >
              <SelectTrigger id={id} onBlur={field.onBlur}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_TDS}>No TDS</SelectItem>
                {TDS_SECTIONS.map((s) => (
                  <SelectItem key={s} value={s}>
                    {PAYABLES_LABELS.tdsSection[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldShell>
        )}
      />
      <TextField
        control={control}
        name={'tdsRate' as FieldPath<T>}
        label="TDS rate (%)"
        inputMode="decimal"
        autoComplete="off"
        hint="On the value before GST"
      />
    </>
  );
}
