'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { InvoiceDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { DetailList } from '@/components/shared/details-drawer';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { DetailCard } from '@/features/customers/detail-card';
import { PdfButton } from '@/features/documents/pdf-button';
import { useCanInProject } from '@/features/projects/permissions';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { financePdfPath, useInvoice } from './api';
import { InvoiceStatusBadge } from './badges';
import { financeErrorText } from './errors';
import { CancelInvoiceDialog, IssueInvoiceDialog } from './finance-dialogs';
import { BackLink, RecordState } from './record-state';

const day = (d: string | null) => formatDate(d ? `${d}T00:00:00Z` : null, { timeZone: 'UTC' });
const BACK = { path: '/finance', label: 'Demands' };

/** One demand: amounts, instalments, payments applied, and issue / cancel. */
export function InvoiceDetail({ invoiceId }: { invoiceId: string }) {
  const { context } = useWorkspace();
  const invoice = useInvoice(context.organization.id, invoiceId);
  if (!invoice.data) return <RecordState query={invoice} noun="Demand" back={BACK} />;
  return <Loaded invoice={invoice.data} onStale={() => void invoice.refetch()} />;
}

function Loaded({ invoice: i, onStale }: { invoice: InvoiceDto; onStale: () => void }) {
  const { context } = useWorkspace();
  const slug = context.organization.slug;
  const canIssue = useCanInProject(i.project.id, 'finance.invoice.issue');
  const canCancel = useCanInProject(i.project.id, 'finance.invoice.cancel');
  const canView = useCanInProject(i.project.id, 'finance.invoice.view');
  const hasLetter =
    canView && (i.status === 'ISSUED' || i.status === 'PARTIALLY_PAID' || i.status === 'PAID');
  const [open, setOpen] = useState<'issue' | 'cancel' | null>(null);
  const hasPayments = i.allocations.some((a) => !a.reversed);
  const actions: { kind: 'issue' | 'cancel'; label: string; variant: 'default' | 'ghost' }[] = [];
  if (i.status === 'DRAFT' && canIssue)
    actions.push({ kind: 'issue', label: 'Issue demand', variant: 'default' });
  if ((i.status === 'DRAFT' || i.status === 'ISSUED') && canCancel && !hasPayments) {
    actions.push({ kind: 'cancel', label: 'Cancel demand', variant: 'ghost' });
  }
  const close = () => {
    setOpen(null);
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BackLink path={BACK.path} label={BACK.label} />
        <PageHeader
          title={i.invoiceNumber ? `Demand ${i.invoiceNumber}` : 'Draft demand'}
          description={`${i.customer.fullName} · booking ${i.booking.bookingNumber}`}
          actions={
            actions.length > 0 || hasLetter ? (
              <>
                {hasLetter ? (
                  <PdfButton
                    path={financePdfPath.demandLetter(i.id)}
                    label="Download demand letter"
                    fallbackName={`${i.invoiceNumber ?? 'demand-letter'}.pdf`}
                    errorText={financeErrorText}
                  />
                ) : null}
                {actions.map((a) => (
                  <Button
                    key={a.kind}
                    variant={a.variant}
                    className={a.kind === 'cancel' ? 'text-danger-text' : undefined}
                    onClick={() => {
                      setOpen(a.kind);
                    }}
                  >
                    {a.label}
                  </Button>
                ))}
              </>
            ) : null
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <InvoiceStatusBadge status={i.status} overdue={i.overdue} />
          <span className="text-[13px] font-semibold tabular-nums">{formatMoney(i.total)}</span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <DetailCard title="Instalments">
          <div className="-mx-4 overflow-x-auto sm:-mx-5">
            <table className="w-full text-[13px]">
              <caption className="sr-only">Instalments on this demand</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className="px-4 py-2 font-medium sm:px-5">
                    Description
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Amount
                  </th>
                  <th scope="col" className="hidden px-2 py-2 text-right font-medium md:table-cell">
                    GST
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Total
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium sm:px-5">
                    Paid
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {i.items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-2 sm:px-5">{item.description}</td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {formatMoney(item.amount)}
                    </td>
                    <td className="hidden px-2 py-2 text-right tabular-nums md:table-cell">
                      {formatMoney(item.gstAmount)}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{formatMoney(item.total)}</td>
                    <td className="px-4 py-2 text-right tabular-nums sm:px-5">
                      {formatMoney(item.paidAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t font-medium">
                <tr>
                  <th scope="row" className="px-4 py-2 text-left sm:px-5">
                    Total
                  </th>
                  <td className="px-2 py-2 text-right tabular-nums">{formatMoney(i.subtotal)}</td>
                  <td className="hidden px-2 py-2 text-right tabular-nums md:table-cell">
                    {formatMoney(i.gstAmount)}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatMoney(i.total)}</td>
                  <td className="px-4 py-2 text-right tabular-nums sm:px-5">
                    {formatMoney(i.paidAmount)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </DetailCard>

        <div className="space-y-6">
          <DetailCard title="Details">
            <DetailList
              items={[
                {
                  label: 'Booking',
                  value: (
                    <Link
                      href={workspaceHref(slug, `/bookings/${i.booking.id}`)}
                      className="font-mono text-xs hover:text-primary hover:underline"
                    >
                      {i.booking.bookingNumber}
                    </Link>
                  ),
                },
                {
                  label: 'Customer',
                  value: (
                    <Link
                      href={workspaceHref(slug, `/customers/${i.customer.id}`)}
                      className="hover:text-primary hover:underline"
                    >
                      {i.customer.fullName}{' '}
                      <span className="font-mono text-xs text-muted-foreground">
                        {i.customer.customerCode}
                      </span>
                    </Link>
                  ),
                },
                { label: 'Project', value: i.project.name },
                { label: 'Issued on', value: day(i.issueDate) },
                { label: 'Due by', value: day(i.dueDate) },
                { label: 'Outstanding', value: formatMoney(i.outstanding) },
                { label: 'Created by', value: i.createdBy.name },
                ...(i.issuedBy ? [{ label: 'Issued by', value: i.issuedBy.name }] : []),
                ...(i.notes ? [{ label: 'Notes', value: i.notes }] : []),
                ...(i.cancelReason ? [{ label: 'Cancelled because', value: i.cancelReason }] : []),
              ]}
            />
          </DetailCard>
          <DetailCard title="Payments applied">
            {i.allocations.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">Nothing paid against it yet.</p>
            ) : (
              <ul className="divide-y text-[13px]">
                {i.allocations.map((a) => (
                  <li
                    key={`${a.paymentId}-${a.amount}`}
                    className="flex justify-between gap-2 py-1.5"
                  >
                    <Link
                      href={workspaceHref(slug, `/finance/payments/${a.paymentId}`)}
                      className="font-mono text-xs hover:text-primary hover:underline"
                    >
                      {a.paymentNumber}
                    </Link>
                    <span className="tabular-nums">
                      {a.reversed ? (
                        <span className="text-muted-foreground line-through">
                          {formatMoney(a.amount)}
                        </span>
                      ) : (
                        formatMoney(a.amount)
                      )}
                      {a.reversed ? (
                        <span className="ml-1 text-xs text-muted-foreground">(released)</span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </DetailCard>
        </div>
      </div>

      <IssueInvoiceDialog invoice={i} open={open === 'issue'} onClose={close} onStale={onStale} />
      <CancelInvoiceDialog invoice={i} open={open === 'cancel'} onClose={close} onStale={onStale} />
    </div>
  );
}
