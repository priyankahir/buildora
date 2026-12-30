import type { BookingStatementDto } from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';
import { hasProjectPermission } from '../authz/project-access.js';
import { todayIn } from '../bookings/booking-pricing.js';
import { loadOrgTimeZone } from '../crm/crm-time.js';
import {
  invoiceSummarySelect,
  money,
  paymentSummarySelect,
  toInvoiceSummaryDto,
  toPaymentSummaryDto,
  ZERO,
} from './receivables-common.js';

/**
 * Money position of one booking. Formulas:
 * - demanded     = Σ total of issued demands (ISSUED / PARTIALLY_PAID / PAID)
 * - received     = Σ CLEARED payments
 * - unallocated  = received − Σ active allocations of cleared payments
 * - outstanding  = Σ (total − paid) of open demands (paid includes cheques awaiting clearance)
 * - overdue      = the part of outstanding on demands past their due date
 * - balanceToCollect = agreement value − received
 */
export function createStatementService(prisma: PrismaClient) {
  return {
    async forBooking(ctx: TenantContext, bookingId: string): Promise<BookingStatementDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const booking = await tx.booking.findFirst({
          where: { id: bookingId, organizationId: ctx.organizationId },
          select: { id: true, projectId: true, agreementValue: true },
        });
        if (!booking) throw new NotFoundError('Booking not found.');
        const keys = ['booking.view', 'finance.invoice.view', 'finance.payment.view'] as const;
        if (!keys.some((k) => hasProjectPermission(ctx, booking.projectId, k))) {
          if (hasProjectPermission(ctx, booking.projectId, 'project.view')) {
            throw new AppError('FORBIDDEN', 'You do not have permission to do this.');
          }
          throw new NotFoundError('Booking not found.');
        }
        const today = todayIn(await loadOrgTimeZone(tx, ctx.organizationId));
        const invoices = await tx.invoice.findMany({
          where: { organizationId: ctx.organizationId, bookingId },
          select: invoiceSummarySelect,
          orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
        });
        const payments = await tx.payment.findMany({
          where: { organizationId: ctx.organizationId, bookingId },
          select: {
            ...paymentSummarySelect,
            allocations: { where: { reversedAt: null }, select: { amount: true } },
          },
          orderBy: [{ paymentDate: 'asc' }, { id: 'asc' }],
        });
        const issued = invoices.filter((i) =>
          ['ISSUED', 'PARTIALLY_PAID', 'PAID'].includes(i.status),
        );
        const demanded = issued.reduce((s, i) => s.plus(i.total), ZERO);
        const cleared = payments.filter((p) => p.status === 'CLEARED');
        const received = cleared.reduce((s, p) => s.plus(p.amount), ZERO);
        const applied = cleared.reduce(
          (s, p) => s.plus(p.allocations.reduce((t, a) => t.plus(a.amount), ZERO)),
          ZERO,
        );
        const invoiceDtos = invoices.map((i) => toInvoiceSummaryDto(i, today));
        const open = issued.filter((i) => i.status !== 'PAID');
        const outstanding = open.reduce((s, i) => s.plus(i.total.minus(i.paidAmount)), ZERO);
        const overdue = open
          .filter((i) => i.dueDate.toISOString().slice(0, 10) < today)
          .reduce((s, i) => s.plus(i.total.minus(i.paidAmount)), ZERO);
        const agreementValue = booking.agreementValue ?? ZERO;
        return {
          bookingId: booking.id,
          agreementValue: money(agreementValue),
          demanded: money(demanded),
          received: money(received),
          unallocated: money(received.minus(applied)),
          outstanding: money(outstanding),
          overdue: money(overdue),
          balanceToCollect: money(agreementValue.minus(received)),
          invoices: invoiceDtos,
          payments: payments.map((p) => toPaymentSummaryDto(p)),
        };
      });
    },
  };
}

export type StatementService = ReturnType<typeof createStatementService>;
