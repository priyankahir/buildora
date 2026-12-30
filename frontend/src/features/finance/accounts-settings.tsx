'use client';

import { Landmark, Pencil, Plus } from 'lucide-react';
import { useId, useState } from 'react';
import { Controller } from 'react-hook-form';
import { toast } from 'sonner';
import {
  ACCOUNT_TYPES,
  FINANCE_LABELS,
  accountInputSchema,
  type AccountDto,
  type AccountInput,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { useAccounts, useSaveAccount } from './api';
import { errorText, financeErrorText } from './errors';

const typeOptions = ACCOUNT_TYPES.map((t) => ({ value: t, label: FINANCE_LABELS.accountType[t] }));

function formValues(account: AccountDto | null): AccountInput {
  return account
    ? {
        code: account.code,
        name: account.name,
        type: account.type,
        parentId: account.parentId,
        isDepositAccount: account.isDepositAccount,
        isActive: account.isActive,
      }
    : {
        code: '',
        name: '',
        type: 'EXPENSE',
        parentId: null,
        isDepositAccount: false,
        isActive: true,
      };
}

export function AccountFormDialog({
  account,
  open,
  onClose,
}: {
  account: AccountDto | null;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const save = useSaveAccount(context.organization.id);
  const depositId = useId();
  const activeId = useId();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(accountInputSchema, { values: formValues(account) });
  const system = account?.systemKey !== null && account?.systemKey !== undefined;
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
      title={account ? `Edit ${account.code} · ${account.name}` : 'New account'}
      description={
        system
          ? 'A system account used by automatic postings: it can be renamed, but its type stays and it cannot be deactivated.'
          : 'Accounts are never deleted; deactivate one you no longer use.'
      }
      submitLabel={account ? 'Save account' : 'Create account'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          if (account) {
            await save.mutateAsync({
              accountId: account.id,
              input: { ...values, version: account.version },
            });
            toast.success('Account saved');
          } else {
            await save.mutateAsync({ accountId: null, input: values });
            toast.success('Account created');
          }
          close();
        } catch (e) {
          if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
            return;
          }
          setFormError(financeErrorText(e, 'Could not save the account.'));
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
        <TextField control={form.control} name="code" label="Code" required />
        <TextField control={form.control} name="name" label="Name" required />
      </div>
      <SelectField
        control={form.control}
        name="type"
        label="Type"
        options={typeOptions}
        disabled={system}
        required
      />
      <Controller
        control={form.control}
        name="isDepositAccount"
        render={({ field }) => (
          <div className="flex items-start gap-2 text-[13px]">
            <Checkbox
              id={depositId}
              checked={field.value}
              disabled={system}
              onCheckedChange={(v) => {
                field.onChange(v === true);
              }}
            />
            <label htmlFor={depositId}>
              Bank or cash account
              <span className="block text-xs text-muted-foreground">
                Offered as “Received into” when recording payments.
              </span>
            </label>
          </div>
        )}
      />
      <Controller
        control={form.control}
        name="isActive"
        render={({ field }) => (
          <div className="flex items-center gap-2 text-[13px]">
            <Checkbox
              id={activeId}
              checked={field.value}
              disabled={system}
              onCheckedChange={(v) => {
                field.onChange(v === true);
              }}
            />
            <label htmlFor={activeId}>Active</label>
          </div>
        )}
      />
    </FormDialog>
  );
}

/** Settings → Chart of accounts. */
export function AccountsSettings() {
  const { context, permissions } = useWorkspace();
  const canManage = useCan('finance.account.manage');
  const canView = canManage || permissions.has('finance.journal.view');
  const accounts = useAccounts(context.organization.id, canView);
  const [editing, setEditing] = useState<AccountDto | null>(null);
  const [creating, setCreating] = useState(false);

  if (!canView) {
    return (
      <EmptyState
        icon={Landmark}
        title="No access to the chart of accounts"
        description="Ask an administrator for the “Manage the chart of accounts” permission."
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Chart of accounts"
        description="The accounts the books are kept in. System accounts are created automatically and used by demands and payments."
        actions={
          canManage ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              <Plus aria-hidden /> New account
            </Button>
          ) : null
        }
      />
      {accounts.isPending ? (
        <TableSkeleton rows={6} columns={4} />
      ) : accounts.isError ? (
        <ErrorState
          message={errorText(accounts.error, 'Could not load the chart of accounts.')}
          onRetry={() => void accounts.refetch()}
        />
      ) : accounts.data.length === 0 ? (
        <EmptyState
          icon={Landmark}
          title="No accounts yet"
          description="The standard accounts are created the first time a demand or payment is recorded."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-[13px]">
            <caption className="sr-only">Chart of accounts</caption>
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-4 py-2 font-medium">
                  Code
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  Type
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  <span className="sr-only">Flags</span>
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {[...accounts.data]
                .sort((a, b) => a.code.localeCompare(b.code))
                .map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2 font-mono text-xs">{a.code}</td>
                    <td className="px-2 py-2">{a.name}</td>
                    <td className="px-2 py-2">{FINANCE_LABELS.accountType[a.type]}</td>
                    <td className="px-2 py-2">
                      <span className="flex flex-wrap gap-1">
                        {a.systemKey ? (
                          <StatusBadge status="SYSTEM" label="System" tone="brand" />
                        ) : null}
                        {a.isDepositAccount ? (
                          <StatusBadge status="DEPOSIT" label="Bank / cash" tone="info" />
                        ) : null}
                        {a.isActive ? null : (
                          <StatusBadge status="INACTIVE" label="Inactive" tone="neutral" />
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right">
                      {canManage ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Edit ${a.code} ${a.name}`}
                          onClick={() => {
                            setEditing(a);
                          }}
                        >
                          <Pencil aria-hidden />
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
      {canManage ? (
        <>
          <AccountFormDialog
            account={null}
            open={creating}
            onClose={() => {
              setCreating(false);
            }}
          />
          <AccountFormDialog
            key={editing?.id ?? 'none'}
            account={editing}
            open={editing !== null}
            onClose={() => {
              setEditing(null);
            }}
          />
        </>
      ) : null}
    </div>
  );
}
