'use client';

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type {
  BookingAgreementInput,
  BookingCancelInput,
  BookingConfirmInput,
  BookingDecisionInput,
  BookingDto,
  BookingHoldInput,
  BookingQuoteDto,
  BookingRegistrationInput,
  BookingReleaseInput,
  BookingStatus,
  BookingSummaryDto,
  BookingTransferInput,
  CursorPageMeta,
  PaymentPlanDto,
  PaymentPlanInput,
  PaymentPlanUpdateInput,
} from '@buildora/shared';
import { apiData, apiRequest } from '@/lib/api-client';

const BOOKINGS = '/organization/bookings';
const PLANS = '/organization/payment-plans';

/** Every key starts with ['org', orgId] so switching organizations drops them all. */
export const bookingKeys = {
  all: (orgId: string) => ['org', orgId, 'bookings'] as const,
  list: (orgId: string, filters: object) => ['org', orgId, 'bookings', 'list', filters] as const,
  detail: (orgId: string, bookingId: string) =>
    ['org', orgId, 'bookings', 'detail', bookingId] as const,
  quote: (orgId: string, bookingId: string, params: object) =>
    ['org', orgId, 'bookings', 'quote', bookingId, params] as const,
  plans: (orgId: string) => ['org', orgId, 'payment-plans'] as const,
  planList: (orgId: string, filters: object) =>
    ['org', orgId, 'payment-plans', 'list', filters] as const,
};

/** Booking changes move units, leads, customers and the audit log too. */
const affected = (orgId: string) =>
  [
    bookingKeys.all(orgId),
    ['org', orgId, 'projects'],
    ['org', orgId, 'crm'],
    ['org', orgId, 'customers'],
    ['org', orgId, 'audit-logs'],
    // Cancelling settles demands and posts journal entries (finance hooks).
    ['org', orgId, 'finance'],
  ] as const;

export interface BookingFilters {
  projectId?: string | undefined;
  status?: BookingStatus[] | undefined;
  customerId?: string | undefined;
  unitId?: string | undefined;
  /** Booking number, customer name/code or unit number (sent from 2 characters). */
  q?: string | undefined;
}

export type BookingPage = { data: BookingSummaryDto[]; meta: CursorPageMeta };

/** Bookings newest first, page by page (cursor); loaded pages stay cached. */
export function useBookings(
  orgId: string,
  filters: BookingFilters,
  pageSize: number,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: bookingKeys.list(orgId, { ...filters, pageSize }),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<BookingPage>(BOOKINGS, {
        organizationId: orgId,
        signal,
        query: {
          pageSize,
          cursor: pageParam,
          projectId: filters.projectId || undefined,
          customerId: filters.customerId || undefined,
          unitId: filters.unitId || undefined,
          q: filters.q || undefined,
          status: filters.status?.length ? filters.status.join(',') : undefined,
        },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.meta.hasMore ? (last.meta.nextCursor ?? undefined) : undefined,
    placeholderData: (previous) => previous,
    enabled,
  });
}

/** A short list (e.g. the bookings of one customer or unit), first page only. */
export function useBookingsOf(
  orgId: string,
  filters: Pick<BookingFilters, 'customerId' | 'unitId'>,
  enabled = true,
) {
  return useQuery({
    queryKey: bookingKeys.list(orgId, { ...filters, pageSize: 20, first: true }),
    queryFn: ({ signal }) =>
      apiRequest<BookingPage>(BOOKINGS, {
        organizationId: orgId,
        signal,
        query: { pageSize: 20, customerId: filters.customerId, unitId: filters.unitId },
      }),
    enabled,
  });
}

export function useBooking(orgId: string, bookingId: string, enabled = true) {
  return useQuery({
    queryKey: bookingKeys.detail(orgId, bookingId),
    queryFn: ({ signal }) =>
      apiData<BookingDto>(`${BOOKINGS}/${bookingId}`, { organizationId: orgId, signal }),
    enabled,
  });
}

/** Price and schedule preview for the confirm dialog (nothing is saved). */
export function useBookingQuote(
  orgId: string,
  bookingId: string,
  params: { paymentPlanId: string | undefined; discountAmount: string },
  enabled = true,
) {
  return useQuery({
    queryKey: bookingKeys.quote(orgId, bookingId, params),
    queryFn: ({ signal }) =>
      apiData<BookingQuoteDto>(`${BOOKINGS}/${bookingId}/quote`, {
        organizationId: orgId,
        signal,
        query: {
          paymentPlanId: params.paymentPlanId || undefined,
          discountAmount: params.discountAmount || '0',
        },
      }),
    placeholderData: keepPreviousData,
    retry: false,
    enabled,
  });
}

function useBookingMutation<TVars>(orgId: string, fn: (vars: TVars) => Promise<BookingDto>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all(
        affected(orgId).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      );
    },
  });
}

export function useHoldUnit(orgId: string) {
  return useBookingMutation(orgId, (input: BookingHoldInput) =>
    apiData<BookingDto>(BOOKINGS, { method: 'POST', body: input, organizationId: orgId }),
  );
}

type Action =
  | { kind: 'release'; input: BookingReleaseInput }
  | { kind: 'confirm'; input: BookingConfirmInput }
  | { kind: 'decision'; input: BookingDecisionInput }
  | { kind: 'agreement'; input: BookingAgreementInput }
  | { kind: 'registration'; input: BookingRegistrationInput }
  | { kind: 'cancel'; input: BookingCancelInput }
  | { kind: 'transfer'; input: BookingTransferInput };

/** Any status change of a booking: POST /bookings/{id}/{kind}. */
export function useBookingAction(orgId: string) {
  return useBookingMutation(orgId, (vars: { bookingId: string } & Action) =>
    apiData<BookingDto>(`${BOOKINGS}/${vars.bookingId}/${vars.kind}`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

/** Reload one booking (after a conflict or a change made elsewhere). */
export function useRefreshBooking(orgId: string) {
  const queryClient = useQueryClient();
  return (bookingId: string) =>
    queryClient.invalidateQueries({ queryKey: bookingKeys.detail(orgId, bookingId) });
}

// ─── Payment plans ───────────────────────────────────────────────────────────────

export function usePaymentPlans(
  orgId: string,
  filters: { projectId?: string | undefined; includeInactive?: boolean },
  enabled = true,
) {
  return useQuery({
    queryKey: bookingKeys.planList(orgId, filters),
    queryFn: ({ signal }) =>
      apiData<PaymentPlanDto[]>(PLANS, {
        organizationId: orgId,
        signal,
        query: {
          projectId: filters.projectId || undefined,
          includeInactive: filters.includeInactive ? 'true' : undefined,
        },
      }),
    enabled,
  });
}

function usePlanMutation<TVars>(orgId: string, fn: (vars: TVars) => Promise<PaymentPlanDto>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: bookingKeys.plans(orgId) }),
        queryClient.invalidateQueries({ queryKey: ['org', orgId, 'audit-logs'] }),
      ]);
    },
  });
}

export function useCreatePlan(orgId: string) {
  return usePlanMutation(orgId, (input: PaymentPlanInput) =>
    apiData<PaymentPlanDto>(PLANS, { method: 'POST', body: input, organizationId: orgId }),
  );
}

export function useUpdatePlan(orgId: string) {
  return usePlanMutation(orgId, (vars: { planId: string; input: PaymentPlanUpdateInput }) =>
    apiData<PaymentPlanDto>(`${PLANS}/${vars.planId}`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}
