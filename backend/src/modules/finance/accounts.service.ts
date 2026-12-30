import {
  ErrorCode,
  type AccountDto,
  type AccountInput,
  type AccountUpdateInput,
  type PermissionKey,
  type SystemAccountKey,
} from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { isUniqueViolation } from '../../database/errors.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { diffFields, writeAudit, type AuditFields } from '../audit/audit.writer.js';
import { versionConflict } from '../projects/projects.service.js';
import { systemAccounts } from './ledger.js';

/**
 * Ledger data is organization-level: every finance ledger permission must be held
 * organization-wide (a project-scoped grant of a finance key does not open the ledger).
 */
export function assertOrgPermission(ctx: TenantContext, ...anyOf: PermissionKey[]): void {
  if (!anyOf.some((k) => ctx.permissions.has(k))) {
    throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do this.');
  }
}

export const accountSelect = {
  id: true,
  code: true,
  name: true,
  type: true,
  parentId: true,
  systemKey: true,
  isDepositAccount: true,
  isActive: true,
  version: true,
} satisfies Prisma.AccountSelect;

type AccountRow = Prisma.AccountGetPayload<{ select: typeof accountSelect }>;

export function toAccountDto(r: AccountRow): AccountDto {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    type: r.type,
    parentId: r.parentId,
    systemKey: r.systemKey as SystemAccountKey | null,
    isDepositAccount: r.isDepositAccount,
    isActive: r.isActive,
    version: r.version,
  };
}

function fieldError(field: string, message: string): AppError {
  return new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
    details: [{ field, message }],
  });
}

const auditFields = (r: AccountRow): AuditFields => ({
  code: r.code,
  name: r.name,
  type: r.type,
  parentId: r.parentId,
  isDepositAccount: r.isDepositAccount,
  isActive: r.isActive,
});

/** The parent must exist here, have the same type, and not create a cycle. */
async function assertParent(
  tx: TenantTx,
  ctx: TenantContext,
  parentId: string | null,
  type: string,
  selfId: string | null,
): Promise<void> {
  if (!parentId) return;
  let current: string | null = parentId;
  const seen = new Set<string>();
  let first = true;
  while (current) {
    if (current === selfId || seen.has(current)) {
      throw fieldError('parentId', 'An account cannot be placed under itself');
    }
    seen.add(current);
    const row: { id: string; type: string; parentId: string | null } | null =
      await tx.account.findFirst({
        where: { id: current, organizationId: ctx.organizationId },
        select: { id: true, type: true, parentId: true },
      });
    if (!row) throw fieldError('parentId', 'Choose an existing account');
    if (first && row.type !== type) {
      throw fieldError('parentId', 'The parent account must be of the same type');
    }
    first = false;
    current = row.parentId;
  }
}

/** Balance of an account over all posted entries (debit − credit). */
async function accountBalance(tx: TenantTx, organizationId: string, accountId: string) {
  const agg = await tx.journalEntryLine.aggregate({
    where: {
      organizationId,
      accountId,
      entry: { status: { in: ['POSTED', 'REVERSED'] } },
    },
    _sum: { debit: true, credit: true },
  });
  return (agg._sum.debit ?? new Prisma.Decimal(0)).minus(agg._sum.credit ?? 0);
}

function codeTaken(err: unknown): boolean {
  return isUniqueViolation(err, 'code');
}

export function createAccountsService(prisma: PrismaClient) {
  return {
    /** The chart of accounts (system accounts are created on first use). */
    async list(ctx: TenantContext): Promise<AccountDto[]> {
      assertOrgPermission(ctx, 'finance.journal.view', 'finance.account.manage');
      return withTenant(prisma, ctx, async (tx) => {
        await systemAccounts(tx, ctx.organizationId);
        const rows = await tx.account.findMany({
          where: { organizationId: ctx.organizationId },
          select: accountSelect,
          orderBy: [{ code: 'asc' }],
        });
        return rows.map(toAccountDto);
      });
    },

    async create(ctx: TenantContext, input: AccountInput): Promise<AccountDto> {
      assertOrgPermission(ctx, 'finance.account.manage');
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          await systemAccounts(tx, ctx.organizationId);
          await assertParent(tx, ctx, input.parentId, input.type, null);
          const id = uuidv7();
          const row = await tx.account.create({
            data: {
              id,
              organizationId: ctx.organizationId,
              code: input.code,
              name: input.name,
              type: input.type,
              parentId: input.parentId,
              isDepositAccount: input.isDepositAccount,
              isActive: input.isActive,
            },
            select: accountSelect,
          });
          await writeAudit(tx, ctx, {
            action: 'account.created',
            entityType: 'account',
            entityId: id,
            entityLabel: `${row.code} ${row.name}`,
            after: auditFields(row),
          });
          return toAccountDto(row);
        });
      } catch (err) {
        if (codeTaken(err)) throw fieldError('code', 'Another account already uses this code');
        throw err;
      }
    },

    /**
     * Change an account (optimistic lock). System accounts keep their type and stay
     * active; an account with a balance cannot be deactivated.
     */
    async update(
      ctx: TenantContext,
      accountId: string,
      input: AccountUpdateInput,
    ): Promise<AccountDto> {
      assertOrgPermission(ctx, 'finance.account.manage');
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const before = await tx.account.findFirst({
            where: { id: accountId, organizationId: ctx.organizationId },
            select: accountSelect,
          });
          if (!before) throw new NotFoundError('Account not found.');
          if (before.version !== input.version) throw versionConflict();
          if (before.systemKey) {
            if (input.type !== before.type) {
              throw fieldError('type', 'The type of a system account cannot change');
            }
            if (!input.isActive) {
              throw fieldError(
                'isActive',
                'System accounts are used by automatic postings and stay active',
              );
            }
          }
          if (input.type !== before.type) {
            const used = await tx.journalEntryLine.count({
              where: { organizationId: ctx.organizationId, accountId },
            });
            if (used > 0) throw fieldError('type', 'An account with entries cannot change type');
            const children = await tx.account.count({
              where: { organizationId: ctx.organizationId, parentId: accountId },
            });
            if (children > 0) throw fieldError('type', 'Move its sub-accounts first');
          }
          await assertParent(tx, ctx, input.parentId, input.type, accountId);
          if (before.isActive && !input.isActive) {
            const balance = await accountBalance(tx, ctx.organizationId, accountId);
            if (!balance.isZero()) {
              throw fieldError(
                'isActive',
                `The account has a balance of ${balance.toFixed(2)}; it cannot be deactivated`,
              );
            }
          }
          const updated = await tx.account.updateMany({
            where: { id: accountId, organizationId: ctx.organizationId, version: input.version },
            data: {
              code: input.code,
              name: input.name,
              type: input.type,
              parentId: input.parentId,
              isDepositAccount: input.isDepositAccount,
              isActive: input.isActive,
              version: { increment: 1 },
            },
          });
          if (updated.count === 0) throw versionConflict();
          const after = await tx.account.findFirstOrThrow({
            where: { id: accountId },
            select: accountSelect,
          });
          const changes = diffFields(auditFields(before), auditFields(after));
          if (changes) {
            await writeAudit(tx, ctx, {
              action: 'account.updated',
              entityType: 'account',
              entityId: accountId,
              entityLabel: `${after.code} ${after.name}`,
              ...changes,
            });
          }
          return toAccountDto(after);
        });
      } catch (err) {
        if (codeTaken(err)) throw fieldError('code', 'Another account already uses this code');
        throw err;
      }
    },
  };
}

export type AccountsService = ReturnType<typeof createAccountsService>;
