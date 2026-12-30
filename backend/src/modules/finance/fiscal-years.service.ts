import { ErrorCode, type FiscalYearDto } from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { todayIn } from '../bookings/booking-pricing.js';
import { resolveTimeZone } from '../crm/crm-time.js';
import { assertOrgPermission } from './accounts.service.js';
import { openFiscalYearFor } from './ledger.js';

const day = (d: Date) => d.toISOString().slice(0, 10);

export function createFiscalYearsService(prisma: PrismaClient) {
  return {
    /** Newest first; the current year is created on first look. */
    async list(ctx: TenantContext): Promise<FiscalYearDto[]> {
      assertOrgPermission(ctx, 'finance.journal.view', 'finance.period.close');
      return withTenant(prisma, ctx, async (tx) => {
        const settings = await tx.organizationSettings.findFirst({
          where: { organizationId: ctx.organizationId },
          select: { timeZone: true },
        });
        const today = todayIn(resolveTimeZone(settings?.timeZone));
        const current = await tx.fiscalYear.findFirst({
          where: {
            organizationId: ctx.organizationId,
            startDate: { lte: new Date(`${today}T00:00:00.000Z`) },
            endDate: { gte: new Date(`${today}T00:00:00.000Z`) },
          },
          select: { id: true },
        });
        if (!current) await openFiscalYearFor(tx, ctx.organizationId, today);
        const rows = await tx.fiscalYear.findMany({
          where: { organizationId: ctx.organizationId },
          select: {
            id: true,
            label: true,
            startDate: true,
            endDate: true,
            status: true,
            closedAt: true,
            closedBy: { select: { id: true, user: { select: { fullName: true } } } },
          },
          orderBy: { startDate: 'desc' },
        });
        return rows.map((r) => ({
          id: r.id,
          label: r.label,
          startDate: day(r.startDate),
          endDate: day(r.endDate),
          status: r.status,
          closedAt: r.closedAt?.toISOString() ?? null,
          closedBy: r.closedBy ? { id: r.closedBy.id, name: r.closedBy.user.fullName } : null,
        }));
      });
    },

    /**
     * Close a fiscal year (finance.period.close): nothing can be posted into it any more.
     * Refused while draft entries dated in it exist. Closing is final (no reopen).
     */
    async close(ctx: TenantContext, fiscalYearId: string): Promise<FiscalYearDto> {
      assertOrgPermission(ctx, 'finance.period.close');
      return withTenant(prisma, ctx, async (tx) => {
        await tx.$queryRaw`SELECT id FROM fiscal_years
                           WHERE id = ${fiscalYearId}::uuid AND organization_id = ${ctx.organizationId}::uuid
                           FOR UPDATE`;
        const year = await tx.fiscalYear.findFirst({
          where: { id: fiscalYearId, organizationId: ctx.organizationId },
          select: { id: true, label: true, startDate: true, endDate: true, status: true },
        });
        if (!year) throw new NotFoundError('Fiscal year not found.');
        if (year.status === 'CLOSED') {
          throw new AppError(ErrorCode.INVALID_STATE, `${year.label} is already closed.`);
        }
        const drafts = await tx.journalEntry.count({
          where: {
            organizationId: ctx.organizationId,
            status: 'DRAFT',
            entryDate: { gte: year.startDate, lte: year.endDate },
          },
        });
        if (drafts > 0) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            `${drafts} draft journal ${drafts === 1 ? 'entry is' : 'entries are'} dated in ${year.label}. Post or re-date ${drafts === 1 ? 'it' : 'them'} first.`,
          );
        }
        const now = new Date();
        await tx.fiscalYear.update({
          where: { id: year.id },
          data: { status: 'CLOSED', closedAt: now, closedByMemberId: ctx.memberId },
          select: { id: true },
        });
        await writeAudit(tx, ctx, {
          action: 'fiscal_year.closed',
          entityType: 'fiscal_year',
          entityId: year.id,
          entityLabel: year.label,
          before: { status: 'OPEN' },
          after: { status: 'CLOSED' },
        });
        return {
          id: year.id,
          label: year.label,
          startDate: day(year.startDate),
          endDate: day(year.endDate),
          status: 'CLOSED',
          closedAt: now.toISOString(),
          closedBy: { id: ctx.memberId, name: ctx.memberName },
        };
      });
    },
  };
}

export type FiscalYearsService = ReturnType<typeof createFiscalYearsService>;
