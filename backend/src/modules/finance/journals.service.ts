import {
  ErrorCode,
  type CursorPageMeta,
  type JournalDraftInput,
  type JournalDraftUpdateInput,
  type JournalEntryDto,
  type JournalListQuery,
  type JournalReverseInput,
  type JournalSource,
} from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { versionConflict } from '../projects/projects.service.js';
import { todayIn } from '../bookings/booking-pricing.js';
import { resolveTimeZone } from '../crm/crm-time.js';
import { assertOrgPermission } from './accounts.service.js';
import { createDraft, postDraft, reverseEntry, updateDraft, type LedgerLine } from './ledger.js';

const ZERO = new Prisma.Decimal(0);
const memberRef = { select: { id: true, user: { select: { fullName: true } } } } as const;
const toMember = (m: { id: string; user: { fullName: string } }) => ({
  id: m.id,
  name: m.user.fullName,
});

export const journalSelect = {
  id: true,
  entryNumber: true,
  entryDate: true,
  status: true,
  narration: true,
  sourceType: true,
  sourceId: true,
  createdByMemberId: true,
  postedAt: true,
  version: true,
  createdAt: true,
  reversalOf: { select: { id: true, entryNumber: true } },
  reversedBy: { select: { id: true, entryNumber: true } },
  createdBy: memberRef,
  postedBy: memberRef,
  lines: {
    select: {
      id: true,
      debit: true,
      credit: true,
      description: true,
      account: { select: { id: true, code: true, name: true } },
      project: { select: { id: true, code: true } },
      customer: { select: { id: true, customerCode: true, fullName: true } },
      booking: { select: { id: true, bookingNumber: true } },
    },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.JournalEntrySelect;

type JournalRow = Prisma.JournalEntryGetPayload<{ select: typeof journalSelect }>;

export function toJournalDto(r: JournalRow): JournalEntryDto {
  return {
    id: r.id,
    entryNumber: r.entryNumber,
    entryDate: r.entryDate.toISOString().slice(0, 10),
    status: r.status,
    narration: r.narration,
    sourceType: r.sourceType as JournalSource,
    sourceId: r.sourceId,
    reversalOf: r.reversalOf,
    reversedBy: r.reversedBy,
    totalDebit: r.lines.reduce((s, l) => s.plus(l.debit), ZERO).toFixed(2),
    totalCredit: r.lines.reduce((s, l) => s.plus(l.credit), ZERO).toFixed(2),
    createdBy: toMember(r.createdBy),
    postedBy: r.postedBy ? toMember(r.postedBy) : null,
    postedAt: r.postedAt?.toISOString() ?? null,
    lines: r.lines.map((l) => ({
      id: l.id,
      account: l.account,
      debit: l.debit.toFixed(2),
      credit: l.credit.toFixed(2),
      description: l.description,
      project: l.project,
      customer: l.customer,
      booking: l.booking,
    })),
    version: r.version,
    createdAt: r.createdAt.toISOString(),
  };
}

/**
 * Database rule violations (immutability trigger, balance trigger, CHECKs) surface as
 * check_violation (SQLSTATE 23514). They mean "not allowed in this state" — never a 500.
 */
export function isCheckViolation(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const text = `${err.message} ${JSON.stringify((err as { meta?: unknown }).meta ?? {})}`;
  return /23514|check_violation|CheckViolation|immutable|not balanced|cannot be (changed|deleted)|cannot change/i.test(
    text,
  );
}

function invalid(message: string): AppError {
  return new AppError(ErrorCode.INVALID_STATE, message);
}

/** Lines as the ledger engine takes them; sub-ledger tags must belong to this org. */
async function toLedgerLines(
  tx: TenantTx,
  ctx: TenantContext,
  input: JournalDraftInput,
): Promise<LedgerLine[]> {
  const check = async (
    ids: (string | null)[],
    count: (ids: string[]) => Promise<number>,
    field: string,
  ) => {
    const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
    if (unique.length > 0 && (await count(unique)) !== unique.length) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
        details: [{ field: `lines.${field}`, message: 'Choose an existing record' }],
      });
    }
  };
  const org = ctx.organizationId;
  await check(
    input.lines.map((l) => l.projectId),
    (ids) => tx.project.count({ where: { organizationId: org, id: { in: ids } } }),
    'projectId',
  );
  await check(
    input.lines.map((l) => l.customerId),
    (ids) => tx.customer.count({ where: { organizationId: org, id: { in: ids } } }),
    'customerId',
  );
  await check(
    input.lines.map((l) => l.bookingId),
    (ids) => tx.booking.count({ where: { organizationId: org, id: { in: ids } } }),
    'bookingId',
  );
  return input.lines.map((l) => ({
    accountId: l.accountId,
    debit: new Prisma.Decimal(l.debit || '0'),
    credit: new Prisma.Decimal(l.credit || '0'),
    description: l.description,
    projectId: l.projectId,
    customerId: l.customerId,
    bookingId: l.bookingId,
  }));
}

async function readJournal(tx: TenantTx, ctx: TenantContext, id: string): Promise<JournalRow> {
  const row = await tx.journalEntry.findFirst({
    where: { id, organizationId: ctx.organizationId },
    select: journalSelect,
  });
  if (!row) throw new NotFoundError('Journal entry not found.');
  return row;
}

async function lockJournal(tx: TenantTx, ctx: TenantContext, id: string): Promise<JournalRow> {
  await tx.$queryRaw`SELECT id FROM journal_entries
                     WHERE id = ${id}::uuid AND organization_id = ${ctx.organizationId}::uuid
                     FOR UPDATE`;
  return readJournal(tx, ctx, id);
}

/** Run a ledger write; database rule violations become INVALID_STATE. */
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof AppError) && isCheckViolation(err)) {
      throw invalid(
        'This change is not allowed: posted entries cannot change and every entry must balance.',
      );
    }
    throw err;
  }
}

export function createJournalsService(prisma: PrismaClient) {
  return {
    /** Newest first (drafts included). */
    async list(
      ctx: TenantContext,
      query: JournalListQuery,
    ): Promise<{ items: JournalEntryDto[]; meta: CursorPageMeta }> {
      assertOrgPermission(ctx, 'finance.journal.view');
      return withTenant(prisma, ctx, async (tx) => {
        const date = (v: string) => new Date(`${v}T00:00:00.000Z`);
        const rows = await tx.journalEntry.findMany({
          where: {
            organizationId: ctx.organizationId,
            AND: [
              query.status?.length ? { status: { in: query.status } } : {},
              query.sourceType?.length ? { sourceType: { in: query.sourceType } } : {},
              query.from ? { entryDate: { gte: date(query.from) } } : {},
              query.to ? { entryDate: { lte: date(query.to) } } : {},
              query.accountId ? { lines: { some: { accountId: query.accountId } } } : {},
              query.q
                ? {
                    OR: [
                      { narration: { contains: query.q, mode: 'insensitive' } },
                      { entryNumber: { contains: query.q, mode: 'insensitive' } },
                    ],
                  }
                : {},
              query.cursor ? { id: { lt: query.cursor } } : {},
            ],
          },
          select: journalSelect,
          orderBy: { id: 'desc' },
          take: query.pageSize + 1,
        });
        const page = toCursorPage(rows, query);
        return { items: page.items.map(toJournalDto), meta: page.meta };
      });
    },

    async get(ctx: TenantContext, id: string): Promise<JournalEntryDto> {
      assertOrgPermission(ctx, 'finance.journal.view');
      return withTenant(prisma, ctx, async (tx) => toJournalDto(await readJournal(tx, ctx, id)));
    },

    /** A manual DRAFT (finance.journal.create). Nothing reaches the ledger until posted. */
    async create(ctx: TenantContext, input: JournalDraftInput): Promise<JournalEntryDto> {
      assertOrgPermission(ctx, 'finance.journal.create');
      return guarded(() =>
        withTenant(prisma, ctx, async (tx) => {
          const id = await createDraft(tx, ctx, {
            entryDate: input.entryDate,
            narration: input.narration,
            lines: await toLedgerLines(tx, ctx, input),
          });
          const row = await readJournal(tx, ctx, id);
          await writeAudit(tx, ctx, {
            action: 'journal.created',
            entityType: 'journal_entry',
            entityId: id,
            entityLabel: row.narration,
            after: { entryDate: input.entryDate, total: toJournalDto(row).totalDebit },
          });
          return toJournalDto(row);
        }),
      );
    },

    /** Change a DRAFT: its author, or anyone who may post journals. */
    async update(
      ctx: TenantContext,
      id: string,
      input: JournalDraftUpdateInput,
    ): Promise<JournalEntryDto> {
      assertOrgPermission(ctx, 'finance.journal.create', 'finance.journal.post');
      return guarded(() =>
        withTenant(prisma, ctx, async (tx) => {
          const before = await lockJournal(tx, ctx, id);
          if (before.status !== 'DRAFT') throw invalid('Only draft entries can be changed.');
          if (
            before.createdByMemberId !== ctx.memberId &&
            !ctx.permissions.has('finance.journal.post')
          ) {
            throw new AppError(ErrorCode.FORBIDDEN, 'Only the author can change this draft.');
          }
          if (before.version !== input.version) throw versionConflict();
          const ok = await updateDraft(tx, ctx, id, input.version, {
            entryDate: input.entryDate,
            narration: input.narration,
            lines: await toLedgerLines(tx, ctx, input),
          });
          if (!ok) throw versionConflict();
          const after = await readJournal(tx, ctx, id);
          await writeAudit(tx, ctx, {
            action: 'journal.updated',
            entityType: 'journal_entry',
            entityId: id,
            entityLabel: after.narration,
            before: {
              entryDate: before.entryDate.toISOString().slice(0, 10),
              total: toJournalDto(before).totalDebit,
            },
            after: { entryDate: input.entryDate, total: toJournalDto(after).totalDebit },
          });
          return toJournalDto(after);
        }),
      );
    },

    /** Post a manual DRAFT (finance.journal.post). Someone other than its author must post it. */
    async post(ctx: TenantContext, id: string, version: number): Promise<JournalEntryDto> {
      assertOrgPermission(ctx, 'finance.journal.post');
      return guarded(() =>
        withTenant(prisma, ctx, async (tx) => {
          const entry = await lockJournal(tx, ctx, id);
          if (entry.status !== 'DRAFT') throw invalid('Only draft entries can be posted.');
          if (entry.version !== version) throw versionConflict();
          if (entry.createdByMemberId === ctx.memberId) {
            throw new AppError(
              ErrorCode.FORBIDDEN,
              'Someone other than the author must post a manual entry.',
            );
          }
          await postDraft(tx, ctx, id);
          const after = await readJournal(tx, ctx, id);
          await writeAudit(tx, ctx, {
            action: 'journal.posted',
            entityType: 'journal_entry',
            entityId: id,
            entityLabel: `${after.entryNumber ?? ''} ${after.narration}`.trim(),
            after: { entryNumber: after.entryNumber, total: toJournalDto(after).totalDebit },
          });
          return toJournalDto(after);
        }),
      );
    },

    /** Reverse a POSTED entry of any source (finance.journal.reverse). Returns the reversal. */
    async reverse(
      ctx: TenantContext,
      id: string,
      input: JournalReverseInput,
    ): Promise<JournalEntryDto> {
      assertOrgPermission(ctx, 'finance.journal.reverse');
      return guarded(() =>
        withTenant(prisma, ctx, async (tx) => {
          const entry = await lockJournal(tx, ctx, id);
          if (entry.status !== 'POSTED') throw invalid('Only posted entries can be reversed.');
          if (entry.version !== input.version) throw versionConflict();
          const settings = await tx.organizationSettings.findFirst({
            where: { organizationId: ctx.organizationId },
            select: { timeZone: true },
          });
          const entryDate = input.entryDate ?? todayIn(resolveTimeZone(settings?.timeZone));
          const reversalId = await reverseEntry(tx, ctx, id, {
            entryDate,
            narration: `Reversal of ${entry.entryNumber ?? ''}: ${input.reason}`.slice(0, 500),
          });
          const reversal = await readJournal(tx, ctx, reversalId);
          await writeAudit(tx, ctx, {
            action: 'journal.reversed',
            entityType: 'journal_entry',
            entityId: id,
            entityLabel: `${entry.entryNumber ?? ''} ${entry.narration}`.trim(),
            before: { status: 'POSTED' },
            after: { status: 'REVERSED', reversal: reversal.entryNumber, reason: input.reason },
          });
          return toJournalDto(reversal);
        }),
      );
    },
  };
}

export type JournalsService = ReturnType<typeof createJournalsService>;
