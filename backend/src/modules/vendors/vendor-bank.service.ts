import {
  ErrorCode,
  type VendorBankAccountDto,
  type VendorBankAccountInput,
  type VendorBankCancelInput,
  type VendorBankDecisionInput,
  type VendorBankRevealDto,
} from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { isUniqueViolation } from '../../database/errors.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { SecretBox } from '../../shared/secret-box.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { versionConflict } from '../projects/projects.service.js';
import {
  assertCanManageVendor,
  assertHolds,
  assertVendorNotArchived,
  loadVendor,
  loadVendorForChange,
  vendorLabel,
} from './vendor-access.js';
import { toBankAccountDto } from './vendors.mapper.js';
import { findBankAccount, findBankAccountSecret } from './vendors.repository.js';

/**
 * Vendor bank accounts (docs/SECURITY.md §3 "Field-level sensitivity").
 *
 * - A new or changed account is a PENDING row; payments may use only the ACTIVE one.
 * - Four-eyes: someone OTHER than the person who entered it approves or rejects it
 *   (`vendor.bank.approve`); the database refuses it too (CHECK four_eyes).
 * - The full number is stored only encrypted (`bankBox`, AES-256-GCM) next to its last 4
 *   digits, and leaves the API only through `revealBankAccount` (audited).
 * - Rows are history: never edited or deleted (database trigger); a correction is a new row.
 * - Audit records name the bank, IFSC and holder, never the account number (not even masked).
 */

const invalidState = (message: string) => new AppError(ErrorCode.INVALID_STATE, message);

const isPendingIndexViolation = (err: unknown) =>
  isUniqueViolation(err, 'vendor_bank_accounts_one_pending') ||
  (err instanceof Error && err.message.includes('vendor_bank_accounts_one_pending'));

const alreadyPending = () =>
  invalidState(
    'A bank account change is already waiting for approval. Withdraw it or have it decided first.',
  );

export function createVendorBankService(deps: { prisma: PrismaClient; bankBox: SecretBox }) {
  const { prisma, bankBox } = deps;

  async function loadAccount(
    tx: TenantTx,
    ctx: TenantContext,
    vendorId: string,
    bankAccountId: string,
  ) {
    const row = await findBankAccount(tx, ctx.organizationId, vendorId, bankAccountId);
    if (!row) throw new NotFoundError('Bank account not found.');
    return row;
  }

  async function reload(tx: TenantTx, ctx: TenantContext, vendorId: string, id: string) {
    return toBankAccountDto(await loadAccount(tx, ctx, vendorId, id));
  }

  /** Whether `accountNumber` is the stored one. An undecryptable value counts as different. */
  function isSameNumber(encrypted: string, accountNumber: string): boolean {
    try {
      return bankBox.decrypt(encrypted) === accountNumber;
    } catch {
      return false;
    }
  }

  return {
    /** Enter a new or changed account (manage permission of every kind of the vendor). */
    async requestBankAccount(
      ctx: TenantContext,
      vendorId: string,
      input: VendorBankAccountInput,
    ): Promise<VendorBankAccountDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const vendor = await loadVendorForChange(tx, ctx, vendorId);
          assertVendorNotArchived(vendor);
          assertCanManageVendor(ctx, vendor);
          if (vendor.bankAccounts.some((b) => b.status === 'PENDING')) throw alreadyPending();
          const active = await tx.vendorBankAccount.findFirst({
            where: { organizationId: ctx.organizationId, vendorId: vendor.id, status: 'ACTIVE' },
            select: { ifsc: true, accountEncrypted: true },
          });
          if (
            active &&
            active.ifsc === input.ifsc &&
            isSameNumber(active.accountEncrypted, input.accountNumber)
          ) {
            throw invalidState('This account is already the active account of this vendor.');
          }
          const id = uuidv7();
          await tx.vendorBankAccount.create({
            data: {
              id,
              organizationId: ctx.organizationId,
              vendorId: vendor.id,
              accountHolderName: input.accountHolderName,
              bankName: input.bankName,
              branch: input.branch ?? null,
              ifsc: input.ifsc,
              accountLast4: input.accountNumber.slice(-4),
              accountEncrypted: bankBox.encrypt(input.accountNumber),
              requestedByMemberId: ctx.memberId,
            },
            select: { id: true },
          });
          await writeAudit(tx, ctx, {
            action: 'vendor.bank_change_requested',
            entityType: 'vendor',
            entityId: vendor.id,
            entityLabel: vendorLabel(vendor),
            after: {
              bankAccountId: id,
              accountHolderName: input.accountHolderName,
              bankName: input.bankName,
              ifsc: input.ifsc,
              replacesActiveAccount: active !== null,
            },
          });
          return reload(tx, ctx, vendor.id, id);
        });
      } catch (err) {
        if (isPendingIndexViolation(err)) throw alreadyPending();
        throw err;
      }
    },

    /**
     * Approve or reject a waiting account (`vendor.bank.approve`, someone other than the
     * requester). Approving replaces the previously active account.
     */
    async decideBankAccount(
      ctx: TenantContext,
      vendorId: string,
      bankAccountId: string,
      input: VendorBankDecisionInput,
    ): Promise<VendorBankAccountDto> {
      assertHolds(ctx, 'vendor.bank.approve');
      return withTenant(prisma, ctx, async (tx) => {
        const vendor = await loadVendorForChange(tx, ctx, vendorId);
        assertVendorNotArchived(vendor);
        const account = await loadAccount(tx, ctx, vendor.id, bankAccountId);
        if (account.status !== 'PENDING') {
          throw invalidState('This bank account change has already been decided.');
        }
        if (account.version !== input.version) throw versionConflict();
        if (account.requestedByMemberId === ctx.memberId) {
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Someone other than the person who entered the account must approve or reject it.',
          );
        }
        const now = new Date();
        const approve = input.decision === 'APPROVE';
        let replaced = 0;
        if (approve) {
          // Before activating: at most one ACTIVE account per vendor (unique index).
          replaced = (
            await tx.vendorBankAccount.updateMany({
              where: { organizationId: ctx.organizationId, vendorId: vendor.id, status: 'ACTIVE' },
              data: { status: 'REPLACED', version: { increment: 1 } },
            })
          ).count;
        }
        const updated = await tx.vendorBankAccount.updateMany({
          where: {
            id: account.id,
            organizationId: ctx.organizationId,
            status: 'PENDING',
            version: input.version,
          },
          data: {
            status: approve ? 'ACTIVE' : 'REJECTED',
            decidedByMemberId: ctx.memberId,
            decidedAt: now,
            rejectionReason: approve ? null : (input.reason ?? null),
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        await writeAudit(tx, ctx, {
          action: approve ? 'vendor.bank_change_approved' : 'vendor.bank_change_rejected',
          entityType: 'vendor',
          entityId: vendor.id,
          entityLabel: vendorLabel(vendor),
          after: {
            bankAccountId: account.id,
            bankName: account.bankName,
            ifsc: account.ifsc,
            requestedBy: account.requestedBy.user.fullName,
            ...(approve
              ? { replacedPreviousAccount: replaced > 0 }
              : { reason: input.reason ?? null }),
          },
        });
        return reload(tx, ctx, vendor.id, account.id);
      });
    },

    /** Withdraw a waiting change (manage permission of the vendor's kinds). */
    async cancelBankAccount(
      ctx: TenantContext,
      vendorId: string,
      bankAccountId: string,
      input: VendorBankCancelInput,
    ): Promise<VendorBankAccountDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const vendor = await loadVendorForChange(tx, ctx, vendorId);
        assertCanManageVendor(ctx, vendor);
        const account = await loadAccount(tx, ctx, vendor.id, bankAccountId);
        if (account.status !== 'PENDING') {
          throw invalidState('Only a change that is still waiting for approval can be withdrawn.');
        }
        const updated = await tx.vendorBankAccount.updateMany({
          where: {
            id: account.id,
            organizationId: ctx.organizationId,
            status: 'PENDING',
            version: input.version,
          },
          data: {
            status: 'CANCELLED',
            decidedByMemberId: ctx.memberId,
            decidedAt: new Date(),
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        await writeAudit(tx, ctx, {
          action: 'vendor.bank_change_withdrawn',
          entityType: 'vendor',
          entityId: vendor.id,
          entityLabel: vendorLabel(vendor),
          after: { bankAccountId: account.id, bankName: account.bankName, ifsc: account.ifsc },
        });
        return reload(tx, ctx, vendor.id, account.id);
      });
    },

    /** The full account number (`vendor.bank.approve`), e.g. to check it against a cheque. */
    async revealBankAccount(
      ctx: TenantContext,
      vendorId: string,
      bankAccountId: string,
    ): Promise<VendorBankRevealDto> {
      assertHolds(ctx, 'vendor.bank.approve');
      return withTenant(prisma, ctx, async (tx) => {
        const vendor = await loadVendor(tx, ctx, vendorId);
        const secret = await findBankAccountSecret(
          tx,
          ctx.organizationId,
          vendor.id,
          bankAccountId,
        );
        if (!secret) throw new NotFoundError('Bank account not found.');
        const accountNumber = bankBox.decrypt(secret.accountEncrypted);
        await writeAudit(tx, ctx, {
          action: 'vendor.bank_revealed',
          entityType: 'vendor',
          entityId: vendor.id,
          entityLabel: vendorLabel(vendor),
          after: { bankAccountId: secret.id, status: secret.status },
        });
        return { accountNumber };
      });
    },
  };
}
