import {
  ErrorCode,
  SYSTEM_ACCOUNTS,
  type JournalSource,
  type SystemAccountKey,
} from '@buildora/shared';
import { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { AppError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';

/**
 * The double-entry engine (docs/DATABASE_SCHEMA.md §5.4). EVERY ledger write goes
 * through `postEntry` / `postDraft` / `reverseEntry`, inside the caller's business
 * transaction, so a payment and its journal entry commit or roll back together.
 *
 * Guarantees (the database re-checks the first two):
 * - an entry is balanced (Σ debit = Σ credit > 0, at least two one-sided lines);
 * - posted entries never change — corrections are reversing entries;
 * - nothing is posted into a CLOSED fiscal year;
 * - JV numbers are gapless and allocated only when an entry is posted.
 */

type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);

export const JOURNAL_SEQUENCE_KEY = 'journal';
export const JOURNAL_NUMBER_PREFIX = 'JV';

export interface LedgerLine {
  accountId: string;
  debit?: Decimal;
  credit?: Decimal;
  description?: string | null;
  projectId?: string | null;
  customerId?: string | null;
  bookingId?: string | null;
}

export interface PostInput {
  /** YYYY-MM-DD. */
  entryDate: string;
  narration: string;
  sourceType: JournalSource;
  sourceId?: string | null;
  reversalOfId?: string | null;
  lines: LedgerLine[];
}

function invalid(message: string): AppError {
  return new AppError(ErrorCode.INVALID_STATE, message);
}

const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

// ─── Chart of accounts ───────────────────────────────────────────────────────────

/**
 * Make sure the organization has every system account, and return their ids. Created
 * lazily on first use (no backfill needed for existing organizations); a custom account
 * that already uses a system code pushes the system account to "<code>-S".
 */
export async function systemAccounts(
  tx: TenantTx,
  organizationId: string,
): Promise<Record<SystemAccountKey, string>> {
  const existing = await tx.account.findMany({
    where: { organizationId, systemKey: { not: null } },
    select: { id: true, systemKey: true },
  });
  const ids = new Map(existing.map((a) => [a.systemKey, a.id]));
  const missing = (Object.keys(SYSTEM_ACCOUNTS) as SystemAccountKey[]).filter((k) => !ids.has(k));
  if (missing.length > 0) {
    const takenCodes = new Set(
      (
        await tx.account.findMany({
          where: { organizationId, code: { in: missing.map((k) => SYSTEM_ACCOUNTS[k].code) } },
          select: { code: true },
        })
      ).map((a) => a.code),
    );
    await tx.account.createMany({
      data: missing.map((key) => {
        const def = SYSTEM_ACCOUNTS[key];
        return {
          id: uuidv7(),
          organizationId,
          code: takenCodes.has(def.code) ? `${def.code}-S` : def.code,
          name: def.name,
          type: def.type,
          systemKey: key,
          isDepositAccount: def.deposit,
        };
      }),
      // Two first-time requests at once: the second insert is skipped, then re-read.
      skipDuplicates: true,
    });
    const all = await tx.account.findMany({
      where: { organizationId, systemKey: { not: null } },
      select: { id: true, systemKey: true },
    });
    for (const a of all) ids.set(a.systemKey, a.id);
  }
  return Object.fromEntries(
    (Object.keys(SYSTEM_ACCOUNTS) as SystemAccountKey[]).map((k) => {
      const id = ids.get(k);
      if (!id) throw new Error(`System account ${k} could not be created`);
      return [k, id];
    }),
  ) as Record<SystemAccountKey, string>;
}

// ─── Fiscal years ────────────────────────────────────────────────────────────────

function fiscalYearBounds(
  date: string,
  startMonth: number,
): { start: string; end: string; label: string } {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const startYear = m >= startMonth ? y : y - 1;
  const start = `${startYear}-${String(startMonth).padStart(2, '0')}-01`;
  const endDate = new Date(Date.UTC(startYear + 1, startMonth - 1, 1));
  endDate.setUTCDate(endDate.getUTCDate() - 1);
  const end = endDate.toISOString().slice(0, 10);
  const label =
    startMonth === 1
      ? `FY ${startYear}`
      : `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  return { start, end, label };
}

/**
 * The fiscal year containing `date`, created on demand from the organization's start
 * month. A CLOSED year refuses postings.
 */
export async function openFiscalYearFor(
  tx: TenantTx,
  organizationId: string,
  date: string,
): Promise<string> {
  const settings = await tx.organizationSettings.findFirst({
    where: { organizationId },
    select: { fiscalYearStartMonth: true },
  });
  const { start, end, label } = fiscalYearBounds(date, settings?.fiscalYearStartMonth ?? 4);
  await tx.fiscalYear.createMany({
    data: [{ id: uuidv7(), organizationId, label, startDate: toDate(start), endDate: toDate(end) }],
    skipDuplicates: true,
  });
  const year = await tx.fiscalYear.findFirstOrThrow({
    where: { organizationId, startDate: { lte: toDate(date) }, endDate: { gte: toDate(date) } },
    select: { id: true, label: true, status: true },
  });
  if (year.status === 'CLOSED') {
    throw invalid(`${year.label} is closed; nothing can be posted on ${date}.`);
  }
  return year.id;
}

// ─── Posting ─────────────────────────────────────────────────────────────────────

/** Drop zero lines, check sides and balance; returns the cleaned lines and total. */
function checkLines(lines: LedgerLine[]): {
  lines: (LedgerLine & { debit: Decimal; credit: Decimal })[];
  total: Decimal;
} {
  const cleaned = lines
    .map((l) => ({ ...l, debit: l.debit ?? ZERO, credit: l.credit ?? ZERO }))
    .filter((l) => !(l.debit.isZero() && l.credit.isZero()));
  for (const l of cleaned) {
    if (
      l.debit.isNegative() ||
      l.credit.isNegative() ||
      (!l.debit.isZero() && !l.credit.isZero())
    ) {
      throw invalid('Each journal line is either a debit or a credit, never negative.');
    }
    if (l.debit.decimalPlaces() > 2 || l.credit.decimalPlaces() > 2) {
      throw invalid('Journal amounts are in rupees and paise (two decimals).');
    }
  }
  const debit = cleaned.reduce((s, l) => s.plus(l.debit), ZERO);
  const credit = cleaned.reduce((s, l) => s.plus(l.credit), ZERO);
  if (cleaned.length < 2 || !debit.equals(credit) || debit.isZero()) {
    throw invalid(
      `The entry is not balanced (debit ${debit.toFixed(2)}, credit ${credit.toFixed(2)}).`,
    );
  }
  return { lines: cleaned, total: debit };
}

async function assertAccountsUsable(tx: TenantTx, organizationId: string, accountIds: string[]) {
  const unique = [...new Set(accountIds)];
  const found = await tx.account.findMany({
    where: { organizationId, id: { in: unique } },
    select: { id: true, isActive: true, code: true },
  });
  if (found.length !== unique.length) throw invalid('An account in this entry does not exist.');
  const inactive = found.find((a) => !a.isActive);
  if (inactive) throw invalid(`Account ${inactive.code} is inactive.`);
}

async function insertLines(
  tx: TenantTx,
  organizationId: string,
  entryId: string,
  lines: LedgerLine[],
) {
  await tx.journalEntryLine.createMany({
    data: lines.map((l, index) => ({
      id: uuidv7(),
      organizationId,
      entryId,
      accountId: l.accountId,
      debit: l.debit ?? ZERO,
      credit: l.credit ?? ZERO,
      description: l.description?.slice(0, 300) ?? null,
      projectId: l.projectId ?? null,
      customerId: l.customerId ?? null,
      bookingId: l.bookingId ?? null,
      sortOrder: index + 1,
    })),
  });
}

/** Number and post a DRAFT entry whose lines are already stored (checked again here). */
async function finalize(
  tx: TenantTx,
  ctx: TenantContext,
  entryId: string,
  entryDate: string,
): Promise<void> {
  const fiscalYearId = await openFiscalYearFor(tx, ctx.organizationId, entryDate);
  const lines = await tx.journalEntryLine.findMany({
    where: { organizationId: ctx.organizationId, entryId },
    select: { accountId: true, debit: true, credit: true },
  });
  checkLines(lines);
  await assertAccountsUsable(
    tx,
    ctx.organizationId,
    lines.map((l) => l.accountId),
  );
  const number = await nextSequenceValue(tx, ctx.organizationId, JOURNAL_SEQUENCE_KEY);
  const posted = await tx.journalEntry.updateMany({
    where: { id: entryId, organizationId: ctx.organizationId, status: 'DRAFT' },
    data: {
      status: 'POSTED',
      entryNumber: formatSequence(JOURNAL_NUMBER_PREFIX, number, 6),
      fiscalYearId,
      postedAt: new Date(),
      postedByMemberId: ctx.memberId,
      version: { increment: 1 },
    },
  });
  if (posted.count === 0) throw invalid('Only draft entries can be posted.');
}

/** Create and post an entry in one step (automatic postings). Returns its id. */
export async function postEntry(
  tx: TenantTx,
  ctx: TenantContext,
  input: PostInput,
): Promise<string> {
  const { lines } = checkLines(input.lines);
  await assertAccountsUsable(
    tx,
    ctx.organizationId,
    lines.map((l) => l.accountId),
  );
  const id = uuidv7();
  await tx.journalEntry.create({
    data: {
      id,
      organizationId: ctx.organizationId,
      entryDate: toDate(input.entryDate),
      narration: input.narration.slice(0, 500),
      sourceType: input.sourceType,
      sourceId: input.sourceId ?? null,
      reversalOfId: input.reversalOfId ?? null,
      createdByMemberId: ctx.memberId,
    },
    select: { id: true },
  });
  await insertLines(tx, ctx.organizationId, id, lines);
  await finalize(tx, ctx, id, input.entryDate);
  return id;
}

/** Create a manual DRAFT (nothing posted, no number yet). */
export async function createDraft(
  tx: TenantTx,
  ctx: TenantContext,
  input: Omit<PostInput, 'sourceType' | 'sourceId' | 'reversalOfId'>,
): Promise<string> {
  const { lines } = checkLines(input.lines);
  await assertAccountsUsable(
    tx,
    ctx.organizationId,
    lines.map((l) => l.accountId),
  );
  const id = uuidv7();
  await tx.journalEntry.create({
    data: {
      id,
      organizationId: ctx.organizationId,
      entryDate: toDate(input.entryDate),
      narration: input.narration.slice(0, 500),
      sourceType: 'MANUAL',
      createdByMemberId: ctx.memberId,
    },
    select: { id: true },
  });
  await insertLines(tx, ctx.organizationId, id, lines);
  return id;
}

/** Replace a DRAFT's date, narration and lines (optimistic lock on `version`). */
export async function updateDraft(
  tx: TenantTx,
  ctx: TenantContext,
  entryId: string,
  version: number,
  input: Omit<PostInput, 'sourceType' | 'sourceId' | 'reversalOfId'>,
): Promise<boolean> {
  const { lines } = checkLines(input.lines);
  await assertAccountsUsable(
    tx,
    ctx.organizationId,
    lines.map((l) => l.accountId),
  );
  const updated = await tx.journalEntry.updateMany({
    where: { id: entryId, organizationId: ctx.organizationId, status: 'DRAFT', version },
    data: {
      entryDate: toDate(input.entryDate),
      narration: input.narration.slice(0, 500),
      version: { increment: 1 },
    },
  });
  if (updated.count === 0) return false;
  await tx.journalEntryLine.deleteMany({ where: { organizationId: ctx.organizationId, entryId } });
  await insertLines(tx, ctx.organizationId, entryId, lines);
  return true;
}

/** Post an existing DRAFT (manual journals). */
export async function postDraft(tx: TenantTx, ctx: TenantContext, entryId: string): Promise<void> {
  const entry = await tx.journalEntry.findFirst({
    where: { id: entryId, organizationId: ctx.organizationId },
    select: { status: true, entryDate: true },
  });
  if (!entry || entry.status !== 'DRAFT') throw invalid('Only draft entries can be posted.');
  await finalize(tx, ctx, entryId, entry.entryDate.toISOString().slice(0, 10));
}

/**
 * Reverse a POSTED entry: a new posted entry with debits and credits swapped (same
 * accounts and tags), linked by reversal_of_id; the original becomes REVERSED.
 * Returns the reversing entry's id.
 */
export async function reverseEntry(
  tx: TenantTx,
  ctx: TenantContext,
  entryId: string,
  options: {
    entryDate: string;
    narration: string;
    sourceType?: JournalSource;
    sourceId?: string | null;
  },
): Promise<string> {
  await tx.$queryRaw`SELECT id FROM journal_entries
                     WHERE id = ${entryId}::uuid AND organization_id = ${ctx.organizationId}::uuid
                     FOR UPDATE`;
  const original = await tx.journalEntry.findFirst({
    where: { id: entryId, organizationId: ctx.organizationId },
    select: {
      status: true,
      lines: {
        select: {
          accountId: true,
          debit: true,
          credit: true,
          description: true,
          projectId: true,
          customerId: true,
          bookingId: true,
        },
        orderBy: { sortOrder: 'asc' },
      },
    },
  });
  if (!original || original.status !== 'POSTED')
    throw invalid('Only posted entries can be reversed.');
  const reversalId = await postEntry(tx, ctx, {
    entryDate: options.entryDate,
    narration: options.narration,
    sourceType: options.sourceType ?? 'REVERSAL',
    sourceId: options.sourceId ?? entryId,
    reversalOfId: entryId,
    lines: original.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })),
  });
  await tx.journalEntry.update({
    where: { id: entryId },
    data: { status: 'REVERSED', version: { increment: 1 } },
    select: { id: true },
  });
  return reversalId;
}
