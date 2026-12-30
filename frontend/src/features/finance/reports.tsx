'use client';

import { FileBarChart } from 'lucide-react';
import { useId, useState } from 'react';
import { FINANCE_LABELS } from '@buildora/shared';
import { FieldShell } from '@/components/shared/form/form-fields';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DetailCard } from '@/features/customers/detail-card';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { useAccounts, useLedger, useTrialBalance } from './api';
import { errorText } from './errors';
import { todayIn } from './money';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (d: string | null) => formatDate(d ? `${d}T00:00:00Z` : null, { timeZone: 'UTC' });
/** Only complete dates reach the API (typing "2027-0" must not fire a request). */
const dateOrUndefined = (v: string) => (DATE.test(v.trim()) ? v.trim() : undefined);
const blank = (v: string) => (v === '0.00' ? '' : formatMoney(v));

function DateInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const invalid = value.trim() !== '' && !DATE.test(value.trim());
  return (
    <FieldShell
      id={id}
      label={label}
      hint="YYYY-MM-DD"
      error={invalid ? 'Use the format YYYY-MM-DD' : undefined}
      className="w-full sm:w-44"
    >
      <Input
        id={id}
        value={value}
        placeholder="YYYY-MM-DD"
        aria-invalid={invalid ? true : undefined}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    </FieldShell>
  );
}

function TrialBalance() {
  const { context } = useWorkspace();
  const [asOf, setAsOf] = useState(todayIn(context.settings.timeZone));
  const report = useTrialBalance(context.organization.id, dateOrUndefined(asOf));
  return (
    <DetailCard
      title="Trial balance"
      description="Balance of every account up to and including the chosen date. Debits and credits must be equal."
    >
      <div className="space-y-4">
        <DateInput label="As of" value={asOf} onChange={setAsOf} />
        {report.isPending ? (
          <TableSkeleton rows={5} columns={3} />
        ) : report.isError ? (
          <ErrorState
            message={errorText(report.error, 'Could not load the trial balance.')}
            onRetry={() => void report.refetch()}
          />
        ) : report.data.rows.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">Nothing posted up to this date.</p>
        ) : (
          <div className="-mx-4 overflow-x-auto sm:-mx-5">
            <table className="w-full text-[13px]">
              <caption className="sr-only">Trial balance as of {day(report.data.asOf)}</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className="px-4 py-2 font-medium sm:px-5">
                    Account
                  </th>
                  <th scope="col" className="hidden px-2 py-2 font-medium md:table-cell">
                    Type
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Debit
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium sm:px-5">
                    Credit
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {report.data.rows.map((r) => (
                  <tr key={r.account.id}>
                    <td className="px-4 py-2 sm:px-5">
                      <span className="font-mono text-xs text-muted-foreground">
                        {r.account.code}
                      </span>{' '}
                      {r.account.name}
                    </td>
                    <td className="hidden px-2 py-2 md:table-cell">
                      {FINANCE_LABELS.accountType[r.account.type]}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{blank(r.debit)}</td>
                    <td className="px-4 py-2 text-right tabular-nums sm:px-5">{blank(r.credit)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t font-medium">
                <tr>
                  <th scope="row" className="px-4 py-2 text-left sm:px-5">
                    Total
                  </th>
                  <td className="hidden md:table-cell" />
                  <td className="px-2 py-2 text-right tabular-nums">
                    {formatMoney(report.data.totalDebit)}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums sm:px-5">
                    {formatMoney(report.data.totalCredit)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </DetailCard>
  );
}

function AccountLedger() {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const accounts = useAccounts(orgId);
  const accountFieldId = useId();
  const [accountId, setAccountId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const ledger = useLedger(orgId, {
    accountId,
    from: dateOrUndefined(from),
    to: dateOrUndefined(to),
  });
  return (
    <DetailCard
      title="Account ledger"
      description="Every posted line of one account with its running balance."
    >
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start">
          <FieldShell id={accountFieldId} label="Account" className="w-full sm:w-72">
            <Select value={accountId} onValueChange={setAccountId}>
              <SelectTrigger id={accountFieldId} className="w-full">
                <SelectValue placeholder="Choose an account" />
              </SelectTrigger>
              <SelectContent>
                {(accounts.data ?? []).map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.code} · {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldShell>
          <DateInput label="From" value={from} onChange={setFrom} />
          <DateInput label="To" value={to} onChange={setTo} />
        </div>
        {!accountId ? (
          <p className="text-[13px] text-muted-foreground">Choose an account to see its ledger.</p>
        ) : ledger.isPending ? (
          <TableSkeleton rows={5} columns={4} />
        ) : ledger.isError ? (
          <ErrorState
            message={errorText(ledger.error, 'Could not load the ledger.')}
            onRetry={() => void ledger.refetch()}
          />
        ) : (
          <div className="-mx-4 overflow-x-auto sm:-mx-5">
            <table className="w-full text-[13px]">
              <caption className="sr-only">Ledger of {ledger.data.account.name}</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className="px-4 py-2 font-medium sm:px-5">
                    Date
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Entry
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Debit
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Credit
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium sm:px-5">
                    Balance
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                <tr className="text-muted-foreground">
                  <td className="px-4 py-2 sm:px-5" colSpan={4}>
                    Opening balance
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums sm:px-5">
                    {formatMoney(ledger.data.openingBalance)}
                  </td>
                </tr>
                {ledger.data.rows.map((r, index) => (
                  <tr key={`${r.entryId}-${String(index)}`}>
                    <td className="px-4 py-2 whitespace-nowrap sm:px-5">{day(r.entryDate)}</td>
                    <td className="px-2 py-2">
                      <span className="font-mono text-xs">{r.entryNumber}</span>
                      <span className="block text-xs text-muted-foreground">
                        {r.description ?? r.narration}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{blank(r.debit)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{blank(r.credit)}</td>
                    <td className="px-4 py-2 text-right tabular-nums sm:px-5">
                      {formatMoney(r.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t font-medium">
                <tr>
                  <th scope="row" colSpan={2} className="px-4 py-2 text-left sm:px-5">
                    Closing balance
                  </th>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {formatMoney(ledger.data.totalDebit)}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {formatMoney(ledger.data.totalCredit)}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums sm:px-5">
                    {formatMoney(ledger.data.closingBalance)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </DetailCard>
  );
}

/** Finance → Reports: trial balance and account ledger. */
export function FinanceReports() {
  const { permissions } = useWorkspace();
  const canView = permissions.has('finance.report.view') || permissions.has('finance.journal.view');
  if (!canView) {
    return (
      <EmptyState
        icon={FileBarChart}
        title="No access to financial reports"
        description="Ask an administrator for the “View financial reports” permission."
      />
    );
  }
  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Figures come only from posted journal entries. Accounting policies (e.g. revenue recognition, GST) are for your accountant to confirm."
      />
      <TrialBalance />
      <AccountLedger />
    </div>
  );
}
