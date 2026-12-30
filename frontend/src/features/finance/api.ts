'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IDEMPOTENCY_KEY_HEADER,
  type AccountDto,
  type AccountInput,
  type AccountUpdateInput,
  type BookingStatementDto,
  type CursorPageMeta,
  type FiscalYearDto,
  type InvoiceCancelInput,
  type InvoiceCreateInput,
  type InvoiceDto,
  type InvoiceIssueInput,
  type InvoiceStatus,
  type InvoiceSummaryDto,
  type JournalDraftInput,
  type JournalDraftUpdateInput,
  type JournalEntryDto,
  type JournalReverseInput,
  type JournalStatus,
  type LedgerDto,
  type PaymentBounceInput,
  type PaymentClearInput,
  type PaymentDto,
  type PaymentRecordInput,
  type PaymentReverseInput,
  type PaymentStatus,
  type PaymentSummaryDto,
  type ReceiptEmailInput,
  type TrialBalanceDto,
} from '@buildora/shared';
import { apiData, apiRequest } from '@/lib/api-client';

const FINANCE = '/organization/finance';

/** Every key starts with ['org', orgId] so switching organizations drops them all. */
export const financeKeys = {
  all: (orgId: string) => ['org', orgId, 'finance'] as const,
  invoices: (orgId: string, filters: object) =>
    ['org', orgId, 'finance', 'invoices', filters] as const,
  invoice: (orgId: string, id: string) => ['org', orgId, 'finance', 'invoice', id] as const,
  payments: (orgId: string, filters: object) =>
    ['org', orgId, 'finance', 'payments', filters] as const,
  payment: (orgId: string, id: string) => ['org', orgId, 'finance', 'payment', id] as const,
  statement: (orgId: string, bookingId: string) =>
    ['org', orgId, 'finance', 'statement', bookingId] as const,
  depositAccounts: (orgId: string) => ['org', orgId, 'finance', 'deposit-accounts'] as const,
  accounts: (orgId: string) => ['org', orgId, 'finance', 'accounts'] as const,
  fiscalYears: (orgId: string) => ['org', orgId, 'finance', 'fiscal-years'] as const,
  journals: (orgId: string, filters: object) =>
    ['org', orgId, 'finance', 'journals', filters] as const,
  journal: (orgId: string, id: string) => ['org', orgId, 'finance', 'journal', id] as const,
  trialBalance: (orgId: string, params: object) =>
    ['org', orgId, 'finance', 'trial-balance', params] as const,
  ledger: (orgId: string, params: object) => ['org', orgId, 'finance', 'ledger', params] as const,
};

/** Money moves touch bookings (schedule rows), finance and the audit log. */
function useInvalidateFinance(orgId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [financeKeys.all(orgId), ['org', orgId, 'bookings'], ['org', orgId, 'audit-logs']].map(
        (queryKey) => queryClient.invalidateQueries({ queryKey }),
      ),
    );
}

type Page<T> = { data: T[]; meta: CursorPageMeta };
type Query = Record<string, string | number | undefined>;

/** Cursor pages of a finance list (loaded pages stay cached). */
function usePagedList<T>(
  key: readonly unknown[],
  path: string,
  orgId: string,
  query: Query,
  enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<T>>(`${FINANCE}${path}`, {
        organizationId: orgId,
        signal,
        query: { ...query, cursor: pageParam },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.meta.hasMore ? (last.meta.nextCursor ?? undefined) : undefined,
    placeholderData: (previous) => previous,
    enabled,
  });
}

const csv = (values: readonly string[] | undefined) =>
  values?.length ? values.join(',') : undefined;

// ─── Demands ─────────────────────────────────────────────────────────────────────

export interface InvoiceFilters {
  projectId?: string | undefined;
  bookingId?: string | undefined;
  status?: InvoiceStatus[] | undefined;
  overdue?: boolean | undefined;
  q?: string | undefined;
}

export function useInvoices(
  orgId: string,
  filters: InvoiceFilters,
  pageSize: number,
  enabled = true,
) {
  return usePagedList<InvoiceSummaryDto>(
    financeKeys.invoices(orgId, { ...filters, pageSize }),
    '/invoices',
    orgId,
    {
      pageSize,
      projectId: filters.projectId || undefined,
      bookingId: filters.bookingId || undefined,
      status: csv(filters.status),
      overdue: filters.overdue ? 'true' : undefined,
      q: filters.q || undefined,
    },
    enabled,
  );
}

export function useInvoice(orgId: string, id: string, enabled = true) {
  return useQuery({
    queryKey: financeKeys.invoice(orgId, id),
    queryFn: ({ signal }) =>
      apiData<InvoiceDto>(`${FINANCE}/invoices/${id}`, { organizationId: orgId, signal }),
    enabled,
  });
}

export function useCreateInvoice(orgId: string) {
  const invalidate = useInvalidateFinance(orgId);
  return useMutation({
    mutationFn: (input: InvoiceCreateInput) =>
      apiData<InvoiceDto>(`${FINANCE}/invoices`, {
        method: 'POST',
        body: input,
        organizationId: orgId,
      }),
    onSuccess: invalidate,
  });
}

type InvoiceAction =
  { kind: 'issue'; input: InvoiceIssueInput } | { kind: 'cancel'; input: InvoiceCancelInput };

export function useInvoiceAction(orgId: string) {
  const invalidate = useInvalidateFinance(orgId);
  return useMutation({
    mutationFn: (vars: { invoiceId: string } & InvoiceAction) =>
      apiData<InvoiceDto>(`${FINANCE}/invoices/${vars.invoiceId}/${vars.kind}`, {
        method: 'POST',
        body: vars.input,
        organizationId: orgId,
      }),
    onSuccess: invalidate,
  });
}

// ─── Payments ────────────────────────────────────────────────────────────────────

export interface PaymentFilters {
  projectId?: string | undefined;
  bookingId?: string | undefined;
  status?: PaymentStatus[] | undefined;
  q?: string | undefined;
}

export function usePayments(
  orgId: string,
  filters: PaymentFilters,
  pageSize: number,
  enabled = true,
) {
  return usePagedList<PaymentSummaryDto>(
    financeKeys.payments(orgId, { ...filters, pageSize }),
    '/payments',
    orgId,
    {
      pageSize,
      projectId: filters.projectId || undefined,
      bookingId: filters.bookingId || undefined,
      status: csv(filters.status),
      q: filters.q || undefined,
    },
    enabled,
  );
}

export function usePayment(orgId: string, id: string, enabled = true) {
  return useQuery({
    queryKey: financeKeys.payment(orgId, id),
    queryFn: ({ signal }) =>
      apiData<PaymentDto>(`${FINANCE}/payments/${id}`, { organizationId: orgId, signal }),
    enabled,
  });
}

/**
 * Record a payment. `idempotencyKey` is created once per dialog and sent on every try,
 * so a retry after a timeout or a double click never records the money twice (the API
 * answers 200 with the original payment).
 */
export function useRecordPayment(orgId: string) {
  const invalidate = useInvalidateFinance(orgId);
  return useMutation({
    mutationFn: (vars: { idempotencyKey: string; input: PaymentRecordInput }) =>
      apiData<PaymentDto>(`${FINANCE}/payments`, {
        method: 'POST',
        body: vars.input,
        organizationId: orgId,
        headers: { [IDEMPOTENCY_KEY_HEADER]: vars.idempotencyKey },
      }),
    onSuccess: invalidate,
  });
}

type PaymentAction =
  | { kind: 'clear'; input: PaymentClearInput }
  | { kind: 'bounce'; input: PaymentBounceInput }
  | { kind: 'reverse'; input: PaymentReverseInput };

export function usePaymentAction(orgId: string) {
  const invalidate = useInvalidateFinance(orgId);
  return useMutation({
    mutationFn: (vars: { paymentId: string } & PaymentAction) =>
      apiData<PaymentDto>(`${FINANCE}/payments/${vars.paymentId}/${vars.kind}`, {
        method: 'POST',
        body: vars.input,
        organizationId: orgId,
      }),
    onSuccess: invalidate,
  });
}

export function useBookingStatement(orgId: string, bookingId: string, enabled = true) {
  return useQuery({
    queryKey: financeKeys.statement(orgId, bookingId),
    queryFn: ({ signal }) =>
      apiData<BookingStatementDto>(`${FINANCE}/bookings/${bookingId}/statement`, {
        organizationId: orgId,
        signal,
      }),
    enabled,
  });
}

export function useDepositAccounts(orgId: string, enabled = true) {
  return useQuery({
    queryKey: financeKeys.depositAccounts(orgId),
    queryFn: ({ signal }) =>
      apiData<AccountDto[]>(`${FINANCE}/deposit-accounts`, { organizationId: orgId, signal }),
    staleTime: 60_000,
    enabled,
  });
}

// ─── Ledger ──────────────────────────────────────────────────────────────────────

export function useAccounts(orgId: string, enabled = true) {
  return useQuery({
    queryKey: financeKeys.accounts(orgId),
    queryFn: ({ signal }) =>
      apiData<AccountDto[]>(`${FINANCE}/accounts`, { organizationId: orgId, signal }),
    staleTime: 30_000,
    enabled,
  });
}

export function useSaveAccount(orgId: string) {
  const invalidate = useInvalidateFinance(orgId);
  return useMutation({
    mutationFn: (
      vars:
        { accountId: null; input: AccountInput } | { accountId: string; input: AccountUpdateInput },
    ) =>
      vars.accountId
        ? apiData<AccountDto>(`${FINANCE}/accounts/${vars.accountId}`, {
            method: 'PUT',
            body: vars.input,
            organizationId: orgId,
          })
        : apiData<AccountDto>(`${FINANCE}/accounts`, {
            method: 'POST',
            body: vars.input,
            organizationId: orgId,
          }),
    onSuccess: invalidate,
  });
}

export function useFiscalYears(orgId: string, enabled = true) {
  return useQuery({
    queryKey: financeKeys.fiscalYears(orgId),
    queryFn: ({ signal }) =>
      apiData<FiscalYearDto[]>(`${FINANCE}/fiscal-years`, { organizationId: orgId, signal }),
    enabled,
  });
}

export function useCloseFiscalYear(orgId: string) {
  const invalidate = useInvalidateFinance(orgId);
  return useMutation({
    mutationFn: (fiscalYearId: string) =>
      apiData<FiscalYearDto>(`${FINANCE}/fiscal-years/${fiscalYearId}/close`, {
        method: 'POST',
        body: {},
        organizationId: orgId,
      }),
    onSuccess: invalidate,
  });
}

export interface JournalFilters {
  status?: JournalStatus[] | undefined;
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
}

export function useJournals(
  orgId: string,
  filters: JournalFilters,
  pageSize: number,
  enabled = true,
) {
  return usePagedList<JournalEntryDto>(
    financeKeys.journals(orgId, { ...filters, pageSize }),
    '/journals',
    orgId,
    {
      pageSize,
      status: csv(filters.status),
      from: filters.from || undefined,
      to: filters.to || undefined,
      q: filters.q || undefined,
    },
    enabled,
  );
}

export function useJournal(orgId: string, id: string, enabled = true) {
  return useQuery({
    queryKey: financeKeys.journal(orgId, id),
    queryFn: ({ signal }) =>
      apiData<JournalEntryDto>(`${FINANCE}/journals/${id}`, { organizationId: orgId, signal }),
    enabled,
  });
}

export function useSaveJournal(orgId: string) {
  const invalidate = useInvalidateFinance(orgId);
  return useMutation({
    mutationFn: (
      vars:
        | { journalId: null; input: JournalDraftInput }
        | { journalId: string; input: JournalDraftUpdateInput },
    ) =>
      vars.journalId
        ? apiData<JournalEntryDto>(`${FINANCE}/journals/${vars.journalId}`, {
            method: 'PUT',
            body: vars.input,
            organizationId: orgId,
          })
        : apiData<JournalEntryDto>(`${FINANCE}/journals`, {
            method: 'POST',
            body: vars.input,
            organizationId: orgId,
          }),
    onSuccess: invalidate,
  });
}

type JournalAction =
  { kind: 'post'; input: { version: number } } | { kind: 'reverse'; input: JournalReverseInput };

export function useJournalAction(orgId: string) {
  const invalidate = useInvalidateFinance(orgId);
  return useMutation({
    mutationFn: (vars: { journalId: string } & JournalAction) =>
      apiData<JournalEntryDto>(`${FINANCE}/journals/${vars.journalId}/${vars.kind}`, {
        method: 'POST',
        body: vars.input,
        organizationId: orgId,
      }),
    onSuccess: invalidate,
  });
}

export function useTrialBalance(orgId: string, asOf: string | undefined, enabled = true) {
  return useQuery({
    queryKey: financeKeys.trialBalance(orgId, { asOf }),
    queryFn: ({ signal }) =>
      apiData<TrialBalanceDto>(`${FINANCE}/reports/trial-balance`, {
        organizationId: orgId,
        signal,
        query: { asOf: asOf || undefined },
      }),
    enabled,
  });
}

export function useLedger(
  orgId: string,
  params: { accountId: string; from?: string | undefined; to?: string | undefined },
  enabled = true,
) {
  return useQuery({
    queryKey: financeKeys.ledger(orgId, params),
    queryFn: ({ signal }) =>
      apiData<LedgerDto>(`${FINANCE}/reports/ledger`, {
        organizationId: orgId,
        signal,
        query: {
          accountId: params.accountId,
          from: params.from || undefined,
          to: params.to || undefined,
        },
      }),
    enabled: enabled && Boolean(params.accountId),
  });
}

// ─── Documents (PDFs) ────────────────────────────────────────────────────────────

/** API paths of the finance PDFs (fetched through the API client: they need the org header). */
export const financePdfPath = {
  receipt: (paymentId: string) => `${FINANCE}/payments/${paymentId}/receipt.pdf`,
  demandLetter: (invoiceId: string) => `${FINANCE}/invoices/${invoiceId}/demand-letter.pdf`,
};

/** Emails the receipt PDF (to the customer's email on file unless `to` is given). */
export function useEmailReceipt(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { paymentId: string; input: ReceiptEmailInput }) =>
      apiRequest<void>(`${FINANCE}/payments/${vars.paymentId}/receipt/email`, {
        method: 'POST',
        body: vars.input,
        organizationId: orgId,
      }),
    // Only the audit log changes (the receipt print is recorded there).
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['org', orgId, 'audit-logs'] }),
  });
}
