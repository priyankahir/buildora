import type { LedgerDto, LedgerQuery, TrialBalanceDto, TrialBalanceQuery } from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';
import { todayIn } from '../bookings/booking-pricing.js';
import { resolveTimeZone } from '../crm/crm-time.js';
import { accountSelect, assertOrgPermission, toAccountDto } from './accounts.service.js';
import { systemAccounts } from './ledger.js';

/**
 * Ledger reports. Balances come from POSTED and REVERSED entries: a reversal is its own
 * posted entry with the sides swapped, so the original and its reversal both count and
 * cancel out. Drafts never count.
 */
const ZERO = new Prisma.Decimal(0);
const COUNTED = { status: { in: ['POSTED', 'REVERSED'] } } satisfies Prisma.JournalEntryWhereInput;
const date = (v: string) => new Date(`${v}T00:00:00.000Z`);

/** Debit-positive for assets and expenses, credit-positive for the rest. */
const debitNormal = (type: string) => type === 'ASSET' || type === 'EXPENSE';

async function today(tx: TenantTx, organizationId: string): Promise<string> {
  const s = await tx.organizationSettings.findFirst({
    where: { organizationId },
    select: { timeZone: true },
  });
  return todayIn(resolveTimeZone(s?.timeZone));
}

export function createReportsService(prisma: PrismaClient) {
  return {
    /** Every account with a non-zero balance up to and including `asOf`. */
    async trialBalance(ctx: TenantContext, query: TrialBalanceQuery): Promise<TrialBalanceDto> {
      assertOrgPermission(ctx, 'finance.report.view', 'finance.journal.view');
      return withTenant(prisma, ctx, async (tx) => {
        await systemAccounts(tx, ctx.organizationId);
        const asOf = query.asOf ?? (await today(tx, ctx.organizationId));
        const groups = await tx.journalEntryLine.groupBy({
          by: ['accountId'],
          where: {
            organizationId: ctx.organizationId,
            ...(query.projectId ? { projectId: query.projectId } : {}),
            entry: { ...COUNTED, entryDate: { lte: date(asOf) } },
          },
          _sum: { debit: true, credit: true },
        });
        const accounts = await tx.account.findMany({
          where: { organizationId: ctx.organizationId, id: { in: groups.map((g) => g.accountId) } },
          select: { id: true, code: true, name: true, type: true },
        });
        const byId = new Map(accounts.map((a) => [a.id, a]));
        let totalDebit = ZERO;
        let totalCredit = ZERO;
        const rows = groups
          .map((g) => {
            const net = (g._sum.debit ?? ZERO).minus(g._sum.credit ?? ZERO);
            const account = byId.get(g.accountId);
            return { account, net };
          })
          .filter(
            (r): r is { account: NonNullable<typeof r.account>; net: Prisma.Decimal } =>
              Boolean(r.account) && !r.net.isZero(),
          )
          .sort((a, b) => a.account.code.localeCompare(b.account.code))
          .map(({ account, net }) => {
            const debit = net.isPositive() ? net : ZERO;
            const credit = net.isNegative() ? net.negated() : ZERO;
            totalDebit = totalDebit.plus(debit);
            totalCredit = totalCredit.plus(credit);
            return { account, debit: debit.toFixed(2), credit: credit.toFixed(2) };
          });
        return {
          asOf,
          rows,
          totalDebit: totalDebit.toFixed(2),
          totalCredit: totalCredit.toFixed(2),
        };
      });
    },

    /** Account statement: opening balance before `from`, then each line with a running balance. */
    async ledger(ctx: TenantContext, query: LedgerQuery): Promise<LedgerDto> {
      assertOrgPermission(ctx, 'finance.report.view', 'finance.journal.view');
      return withTenant(prisma, ctx, async (tx) => {
        const account = await tx.account.findFirst({
          where: { id: query.accountId, organizationId: ctx.organizationId },
          select: accountSelect,
        });
        if (!account) throw new NotFoundError('Account not found.');
        const sign = debitNormal(account.type) ? 1 : -1;
        const signed = (debit: Prisma.Decimal, credit: Prisma.Decimal) =>
          sign === 1 ? debit.minus(credit) : credit.minus(debit);
        const base = {
          organizationId: ctx.organizationId,
          accountId: account.id,
          ...(query.projectId ? { projectId: query.projectId } : {}),
        };
        const opening = query.from
          ? await tx.journalEntryLine.aggregate({
              where: { ...base, entry: { ...COUNTED, entryDate: { lt: date(query.from) } } },
              _sum: { debit: true, credit: true },
            })
          : null;
        const openingBalance = opening
          ? signed(opening._sum.debit ?? ZERO, opening._sum.credit ?? ZERO)
          : ZERO;
        const lines = await tx.journalEntryLine.findMany({
          where: {
            ...base,
            entry: {
              ...COUNTED,
              ...(query.from || query.to
                ? {
                    entryDate: {
                      ...(query.from ? { gte: date(query.from) } : {}),
                      ...(query.to ? { lte: date(query.to) } : {}),
                    },
                  }
                : {}),
            },
          },
          select: {
            debit: true,
            credit: true,
            description: true,
            entry: { select: { id: true, entryNumber: true, entryDate: true, narration: true } },
          },
          orderBy: [
            { entry: { entryDate: 'asc' } },
            { entry: { entryNumber: 'asc' } },
            { sortOrder: 'asc' },
          ],
          take: 5000,
        });
        let balance = openingBalance;
        let totalDebit = ZERO;
        let totalCredit = ZERO;
        const rows = lines.map((l) => {
          balance = balance.plus(signed(l.debit, l.credit));
          totalDebit = totalDebit.plus(l.debit);
          totalCredit = totalCredit.plus(l.credit);
          return {
            entryId: l.entry.id,
            entryNumber: l.entry.entryNumber ?? '',
            entryDate: l.entry.entryDate.toISOString().slice(0, 10),
            narration: l.entry.narration,
            description: l.description,
            debit: l.debit.toFixed(2),
            credit: l.credit.toFixed(2),
            balance: balance.toFixed(2),
          };
        });
        return {
          account: toAccountDto(account),
          openingBalance: openingBalance.toFixed(2),
          rows,
          closingBalance: balance.toFixed(2),
          totalDebit: totalDebit.toFixed(2),
          totalCredit: totalCredit.toFixed(2),
        };
      });
    },
  };
}

export type ReportsService = ReturnType<typeof createReportsService>;
