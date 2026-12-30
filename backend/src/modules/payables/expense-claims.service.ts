import {
  EXPENSE_CATEGORY_ACCOUNT,
  EXPENSE_CLAIM_STATUSES,
  PAYABLES_LABELS,
  type CursorPageMeta,
  type ExpenseClaimDetailDto,
  type ExpenseClaimDto,
  type ExpenseClaimInput,
  type ExpenseClaimListQuery,
  type ExpenseClaimStatus,
  type PayablesVersionInput,
  type PermissionKey,
  type ReimbursementInput,
} from '@buildora/shared';
import type { Prisma, PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { approvalFor, cancelApproval, openApproval } from '../approvals/approval-engine.js';
import type { ApprovalHandler } from '../approvals/approvals.service.js';
import { writeAudit } from '../audit/audit.writer.js';
import { hasProjectPermission } from '../authz/project-access.js';
import { invalidField } from '../bookings/booking-common.js';
import { toMemberRef } from '../customers/customers.mapper.js';
import { postEntry, systemAccounts, type LedgerLine } from '../finance/ledger.js';
import { versionConflict } from '../projects/projects.service.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';
import {
  D,
  ZERO,
  assertPayFromAccount,
  dateOnly,
  forbidden,
  invalidState,
  orgToday,
} from './payables-common.js';
import { journalRef, toClaimDto, toClaimLineDto } from './payables.mapper.js';
import {
  claimSelect,
  findClaim,
  listClaimLines,
  lockRow,
  type ClaimRow,
} from './payables.repository.js';

/**
 * Who sees which claims: everyone sees their own; finance (view, approve or reimburse,
 * organization-wide) sees all. Others' claims answer 404.
 */
const SEE_ALL_CLAIMS: PermissionKey[] = [
  'finance.expense.view',
  'finance.expense.approve',
  'finance.expense.reimburse',
];

export const seesAllClaims = (ctx: TenantContext) =>
  SEE_ALL_CLAIMS.some((k) => ctx.permissions.has(k));

export function canSeeClaim(ctx: TenantContext, claim: { claimantMemberId: string }): boolean {
  return claim.claimantMemberId === ctx.memberId || seesAllClaims(ctx);
}

async function loadClaim(tx: TenantTx, ctx: TenantContext, id: string): Promise<ClaimRow> {
  const row = await findClaim(tx, ctx.organizationId, id);
  if (!row || !canSeeClaim(ctx, row)) throw new NotFoundError('Expense claim not found.');
  return row;
}

async function lockClaim(tx: TenantTx, ctx: TenantContext, id: string): Promise<ClaimRow> {
  await lockRow(tx, 'expense_claims', ctx.organizationId, id);
  const row = await findClaim(tx, ctx.organizationId, id);
  if (!row) throw new NotFoundError('Expense claim not found.');
  return row;
}

async function lockPending(tx: TenantTx, ctx: TenantContext, id: string): Promise<ClaimRow> {
  const row = await lockClaim(tx, ctx, id);
  if (row.status !== 'PENDING_APPROVAL') {
    throw invalidState('Only a claim waiting for approval can change this way.');
  }
  return row;
}

async function claimDetail(
  tx: TenantTx,
  ctx: TenantContext,
  row: ClaimRow,
): Promise<ExpenseClaimDetailDto> {
  const lines = await listClaimLines(tx, ctx.organizationId, row.id);
  return {
    ...toClaimDto(row),
    lines: lines.map(toClaimLineDto),
    notes: row.notes,
    approval: await approvalFor(tx, ctx, 'EXPENSE_CLAIM', row.id),
    journal: journalRef(row.journalEntry),
    reimbursement:
      row.status === 'REIMBURSED' &&
      row.reimbursementDate &&
      row.reimbursementMode &&
      row.paidFrom &&
      row.reimbursedBy
        ? {
            paymentDate: row.reimbursementDate.toISOString().slice(0, 10),
            mode: row.reimbursementMode,
            referenceNumber: row.reimbursementReference,
            paidFrom: row.paidFrom,
            paidBy: toMemberRef(row.reimbursedBy),
            journal: journalRef(row.reimbursementJournal),
          }
        : null,
    rejectionReason: row.rejectionReason,
  };
}

const label = (row: { claimNumber: string; claimant: { user: { fullName: string } } }) =>
  `${row.claimNumber} · ${row.claimant.user.fullName}`;

/** What the approvals engine does when a claim is decided. Approval posts the expense. */
export const expenseClaimApprovalHandler: ApprovalHandler = {
  async onApproved(tx, ctx, claimId) {
    const row = await lockPending(tx, ctx, claimId);
    const lines = await listClaimLines(tx, ctx.organizationId, row.id);
    const accounts = await systemAccounts(tx, ctx.organizationId);
    const byAccount = new Map<string, Prisma.Decimal>();
    for (const l of lines) {
      const id = accounts[EXPENSE_CATEGORY_ACCOUNT[l.category]];
      byAccount.set(id, (byAccount.get(id) ?? ZERO).add(l.amount));
    }
    const ledger: LedgerLine[] = [...byAccount].map(([accountId, value]) => ({
      accountId,
      debit: value,
      description: row.title,
      projectId: row.projectId,
    }));
    ledger.push({
      accountId: accounts.STAFF_REIMBURSEMENT_PAYABLE,
      credit: row.total,
      description: row.claimant.user.fullName,
      projectId: row.projectId,
    });
    const journalEntryId = await postEntry(tx, ctx, {
      entryDate: await orgToday(tx, ctx.organizationId),
      narration: `${row.claimNumber} · ${row.title} (${row.claimant.user.fullName})`,
      sourceType: 'EXPENSE_CLAIM',
      sourceId: row.id,
      lines: ledger,
    });
    await tx.expenseClaim.updateMany({
      where: { organizationId: ctx.organizationId, id: row.id },
      data: {
        status: 'APPROVED',
        journalEntryId,
        decidedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await writeAudit(tx, ctx, {
      action: 'expense_claim.approved',
      entityType: 'expense_claim',
      entityId: row.id,
      entityLabel: label(row),
      after: { total: row.total.toFixed(2) },
    });
  },
  async onRejected(tx, ctx, claimId, reason) {
    const row = await lockPending(tx, ctx, claimId);
    await tx.expenseClaim.updateMany({
      where: { organizationId: ctx.organizationId, id: row.id },
      data: {
        status: 'REJECTED',
        rejectionReason: reason,
        decidedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await writeAudit(tx, ctx, {
      action: 'expense_claim.rejected',
      entityType: 'expense_claim',
      entityId: row.id,
      entityLabel: label(row),
      after: { reason },
    });
  },
};

export function createExpenseClaimsService(prisma: PrismaClient) {
  return {
    async list(
      ctx: TenantContext,
      query: ExpenseClaimListQuery,
    ): Promise<{ items: ExpenseClaimDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const status = (EXPENSE_CLAIM_STATUSES as readonly string[]).includes(query.status ?? '')
          ? (query.status as ExpenseClaimStatus)
          : undefined;
        const onlyMine = query.mine || !seesAllClaims(ctx);
        const rows = await tx.expenseClaim.findMany({
          where: {
            AND: [
              { organizationId: ctx.organizationId },
              onlyMine ? { claimantMemberId: ctx.memberId } : {},
              status ? { status } : {},
              query.q
                ? {
                    OR: [
                      { claimNumber: { contains: query.q, mode: 'insensitive' } },
                      { title: { contains: query.q, mode: 'insensitive' } },
                    ],
                  }
                : {},
              query.cursor ? { id: { lt: query.cursor } } : {},
            ],
          },
          orderBy: { id: 'desc' },
          take: query.pageSize + 1,
          select: claimSelect,
        });
        const page = toCursorPage(rows, query);
        return { items: page.items.map(toClaimDto), meta: page.meta };
      });
    },

    async get(ctx: TenantContext, id: string): Promise<ExpenseClaimDetailDto> {
      return withTenant(prisma, ctx, async (tx) =>
        claimDetail(tx, ctx, await loadClaim(tx, ctx, id)),
      );
    },

    /** Submit a claim for money spent; it waits for approval (in its project, if any). */
    async create(ctx: TenantContext, input: ExpenseClaimInput): Promise<ExpenseClaimDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        if (input.projectId) {
          const project = await tx.project.findFirst({
            where: { organizationId: ctx.organizationId, id: input.projectId },
            select: { id: true },
          });
          if (!project || !hasProjectPermission(ctx, project.id, 'project.view')) {
            throw invalidField('projectId', 'Choose one of your projects');
          }
        }
        const today = await orgToday(tx, ctx.organizationId);
        input.lines.forEach((l, i) => {
          if (l.expenseDate > today) {
            throw invalidField(`lines[${i}].expenseDate`, 'Cannot be in the future');
          }
        });
        const total = input.lines.reduce((s, l) => s.add(D(l.amount)), ZERO);
        const id = uuidv7();
        const claimNumber = formatSequence(
          'EXP',
          await nextSequenceValue(tx, ctx.organizationId, 'expense_claim'),
        );
        await tx.expenseClaim.create({
          data: {
            id,
            organizationId: ctx.organizationId,
            claimNumber,
            status: 'PENDING_APPROVAL',
            title: input.title,
            projectId: input.projectId ?? null,
            claimantMemberId: ctx.memberId,
            total,
            notes: input.notes ?? null,
          },
          select: { id: true },
        });
        await tx.expenseClaimLine.createMany({
          data: input.lines.map((l, i) => ({
            id: uuidv7(),
            organizationId: ctx.organizationId,
            claimId: id,
            lineNo: i + 1,
            expenseDate: dateOnly(l.expenseDate),
            category: l.category,
            description: l.description,
            amount: D(l.amount),
          })),
        });
        await openApproval(tx, ctx, {
          entityType: 'EXPENSE_CLAIM',
          entityId: id,
          entityLabel: `${claimNumber} · ${input.title}`,
          amount: total,
          projectId: input.projectId ?? null,
        });
        await writeAudit(tx, ctx, {
          action: 'expense_claim.submitted',
          entityType: 'expense_claim',
          entityId: id,
          entityLabel: claimNumber,
          after: {
            title: input.title,
            total: total.toFixed(2),
            lines: input.lines.map(
              (l) =>
                `${l.expenseDate} ${PAYABLES_LABELS.expenseCategory[l.category]}: ${D(l.amount).toFixed(2)}`,
            ),
          },
        });
        return claimDetail(tx, ctx, await loadClaim(tx, ctx, id));
      });
    },

    /** The claimant withdraws a claim still waiting for approval. */
    async withdraw(
      ctx: TenantContext,
      id: string,
      input: PayablesVersionInput,
    ): Promise<ExpenseClaimDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        await loadClaim(tx, ctx, id);
        await cancelApproval(tx, ctx, 'EXPENSE_CLAIM', id); // approval request first
        const row = await lockPending(tx, ctx, id);
        if (row.claimantMemberId !== ctx.memberId) {
          throw forbidden('Only the person who submitted this claim can withdraw it.');
        }
        if (row.version !== input.version) throw versionConflict();
        await tx.expenseClaim.updateMany({
          where: { organizationId: ctx.organizationId, id: row.id },
          data: { status: 'CANCELLED', version: { increment: 1 } },
        });
        await writeAudit(tx, ctx, {
          action: 'expense_claim.withdrawn',
          entityType: 'expense_claim',
          entityId: row.id,
          entityLabel: label(row),
        });
        return claimDetail(tx, ctx, await loadClaim(tx, ctx, id));
      });
    },

    /** Pay the claimant back: Dr reimbursements payable, Cr the bank/cash account. */
    async reimburse(
      ctx: TenantContext,
      id: string,
      input: ReimbursementInput,
    ): Promise<ExpenseClaimDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await lockClaim(tx, ctx, id);
        if (row.status !== 'APPROVED') {
          throw invalidState('Only an approved claim can be reimbursed.');
        }
        if (row.claimantMemberId === ctx.memberId) {
          throw forbidden('You cannot reimburse your own claim.');
        }
        if (row.version !== input.version) throw versionConflict();
        const today = await orgToday(tx, ctx.organizationId);
        if (input.paymentDate > today) throw invalidField('paymentDate', 'Cannot be in the future');
        const paidFrom = await assertPayFromAccount(tx, ctx, input.paidFromAccountId);
        const accounts = await systemAccounts(tx, ctx.organizationId);
        const reimbursementJournalEntryId = await postEntry(tx, ctx, {
          entryDate: input.paymentDate,
          narration: `${row.claimNumber} reimbursed to ${row.claimant.user.fullName}`,
          sourceType: 'EXPENSE_REIMBURSEMENT',
          sourceId: row.id,
          lines: [
            {
              accountId: accounts.STAFF_REIMBURSEMENT_PAYABLE,
              debit: row.total,
              description: row.claimant.user.fullName,
              projectId: row.projectId,
            },
            { accountId: paidFrom.id, credit: row.total, description: row.claimNumber },
          ],
        });
        await tx.expenseClaim.updateMany({
          where: { organizationId: ctx.organizationId, id: row.id },
          data: {
            status: 'REIMBURSED',
            reimbursementDate: dateOnly(input.paymentDate),
            reimbursementMode: input.mode,
            reimbursementReference: input.referenceNumber ?? null,
            paidFromAccountId: paidFrom.id,
            reimbursedByMemberId: ctx.memberId,
            reimbursedAt: new Date(),
            reimbursementJournalEntryId,
            version: { increment: 1 },
          },
        });
        await writeAudit(tx, ctx, {
          action: 'expense_claim.reimbursed',
          entityType: 'expense_claim',
          entityId: row.id,
          entityLabel: label(row),
          after: {
            amount: row.total.toFixed(2),
            paymentDate: input.paymentDate,
            mode: input.mode,
            from: `${paidFrom.code} ${paidFrom.name}`,
          },
        });
        return claimDetail(tx, ctx, await loadClaim(tx, ctx, id));
      });
    },
  };
}

export type ExpenseClaimsService = ReturnType<typeof createExpenseClaimsService>;
