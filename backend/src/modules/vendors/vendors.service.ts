import {
  ErrorCode,
  type CursorPageMeta,
  type VendorDetailDto,
  type VendorDto,
  type VendorInput,
  type VendorListQuery,
  type VendorUpdateInput,
} from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { isUniqueViolation } from '../../database/errors.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { SecretBox } from '../../shared/secret-box.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { versionConflict } from '../projects/projects.service.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';
import { createVendorBankService } from './vendor-bank.service.js';
import {
  assertCanManageVendor,
  assertVendorNotArchived,
  canViewVendor,
  loadVendor,
  loadVendorForChange,
  vendorLabel,
  vendorVisibilityWhere,
} from './vendor-access.js';
import {
  VENDOR_CODE_PREFIX,
  VENDOR_SEQUENCE_KEY,
  vendorAuditChanges,
  vendorData,
} from './vendor-writer.js';
import { toBankAccountDto, toVendorDto } from './vendors.mapper.js';
import {
  findActiveVendorByGstin,
  findVendor,
  listBankAccounts,
  listVendors,
  type VendorRow,
} from './vendors.repository.js';

const gstinTaken = (other?: { vendorCode: string; name: string }) =>
  new AppError(ErrorCode.CONFLICT, 'Another active vendor has this GSTIN.', {
    details: [
      {
        field: 'gstin',
        message: other
          ? `${vendorLabel(other)} already has this GSTIN`
          : 'Another active vendor already has this GSTIN',
      },
    ],
  });

/** The partial unique index on (organization, GSTIN) of active vendors. */
const isGstinViolation = (err: unknown) =>
  isUniqueViolation(err, 'gstin') ||
  (err instanceof Error && err.message.includes('vendors_active_gstin_key'));

async function reloadVendor(tx: TenantTx, ctx: TenantContext, vendorId: string) {
  const row = await findVendor(tx, ctx.organizationId, vendorId);
  if (!row) throw new Error('Vendor missing after it was written.');
  return row;
}

async function assertGstinFree(
  tx: TenantTx,
  ctx: TenantContext,
  gstin: string | null,
  excludeVendorId?: string,
): Promise<void> {
  if (!gstin) return;
  const other = await findActiveVendorByGstin(tx, ctx.organizationId, gstin, excludeVendorId);
  // The caller may not be allowed to see the other vendor (e.g. a supplier when they
  // manage contractors only): name it only when they can.
  if (other) throw gstinTaken(canViewVendor(ctx, other) ? other : undefined);
}

/** Audit snapshot source: a vendor row in the shape `vendorData` produces. */
const auditSource = (row: VendorRow) => ({
  name: row.name,
  legalName: row.legalName,
  isSupplier: row.isSupplier,
  isContractor: row.isContractor,
  category: row.category,
  gstin: row.gstin,
  pan: row.pan,
  contactName: row.contactName,
  phone: row.phone,
  email: row.email,
  addressLine: row.addressLine,
  city: row.city,
  state: row.state,
  pincode: row.pincode,
  paymentTermsDays: row.paymentTermsDays,
  notes: row.notes,
});

/**
 * Vendors & contractors (Phase 7.1): one organization-level list. Visibility and change
 * rights follow the vendor's kinds (vendor-access.ts). Bank accounts: vendor-bank.service.ts.
 */
export function createVendorsService(deps: { prisma: PrismaClient; bankBox: SecretBox }) {
  const { prisma } = deps;

  return {
    async list(
      ctx: TenantContext,
      query: VendorListQuery,
    ): Promise<{ items: VendorDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const rows = await listVendors(tx, ctx.organizationId, query, vendorVisibilityWhere(ctx));
        const page = toCursorPage(rows, query);
        return { items: page.items.map(toVendorDto), meta: page.meta };
      });
    },

    /** Manage permission of every kind the new vendor has. One active vendor per GSTIN. */
    async create(ctx: TenantContext, input: VendorInput): Promise<VendorDto> {
      assertCanManageVendor(ctx, input);
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const data = vendorData(input);
          await assertGstinFree(tx, ctx, data.gstin);
          const id = uuidv7();
          const value = await nextSequenceValue(tx, ctx.organizationId, VENDOR_SEQUENCE_KEY);
          const vendorCode = formatSequence(VENDOR_CODE_PREFIX, value);
          await tx.vendor.create({
            data: {
              id,
              organizationId: ctx.organizationId,
              vendorCode,
              createdByMemberId: ctx.memberId,
              ...data,
            },
            select: { id: true },
          });
          await writeAudit(tx, ctx, {
            action: 'vendor.created',
            entityType: 'vendor',
            entityId: id,
            entityLabel: vendorLabel({ vendorCode, name: data.name }),
            after: { vendorCode, ...vendorAuditChanges(null, data)?.after },
          });
          return toVendorDto(await reloadVendor(tx, ctx, id));
        });
      } catch (err) {
        if (isGstinViolation(err)) throw gstinTaken();
        throw err;
      }
    },

    /** Details with the bank account history (masked). */
    async get(ctx: TenantContext, vendorId: string): Promise<VendorDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await loadVendor(tx, ctx, vendorId);
        const accounts = await listBankAccounts(tx, ctx.organizationId, row.id);
        return { ...toVendorDto(row), bankAccounts: accounts.map(toBankAccountDto) };
      });
    },

    /**
     * Replace the editable details (optimistic lock). Needs the manage permission of every
     * kind the vendor has before AND after (adding or removing a kind included).
     */
    async update(
      ctx: TenantContext,
      vendorId: string,
      input: VendorUpdateInput,
    ): Promise<VendorDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const before = await loadVendorForChange(tx, ctx, vendorId);
          assertVendorNotArchived(before);
          assertCanManageVendor(ctx, before, input);
          const data = vendorData(input);
          if (data.gstin !== before.gstin) await assertGstinFree(tx, ctx, data.gstin, before.id);
          const updated = await tx.vendor.updateMany({
            where: { id: before.id, organizationId: ctx.organizationId, version: input.version },
            data: { ...data, version: { increment: 1 } },
          });
          if (updated.count === 0) throw versionConflict();
          const after = await reloadVendor(tx, ctx, before.id);
          const changes = vendorAuditChanges(auditSource(before), auditSource(after));
          if (changes) {
            await writeAudit(tx, ctx, {
              action: 'vendor.updated',
              entityType: 'vendor',
              entityId: after.id,
              entityLabel: vendorLabel(after),
              ...changes,
            });
          }
          return toVendorDto(after);
        });
      } catch (err) {
        if (isGstinViolation(err)) throw gstinTaken();
        throw err;
      }
    },

    /**
     * Archive: hidden from lists, read-only, kept for history. A bank account change that
     * is still waiting is withdrawn with it (nobody should approve it any more).
     */
    async archive(ctx: TenantContext, vendorId: string): Promise<void> {
      await withTenant(prisma, ctx, async (tx) => {
        const row = await loadVendorForChange(tx, ctx, vendorId);
        assertVendorNotArchived(row);
        assertCanManageVendor(ctx, row);
        const withdrawn = await tx.vendorBankAccount.updateMany({
          where: { organizationId: ctx.organizationId, vendorId: row.id, status: 'PENDING' },
          data: {
            status: 'CANCELLED',
            decidedByMemberId: ctx.memberId,
            decidedAt: new Date(),
            version: { increment: 1 },
          },
        });
        await tx.vendor.updateMany({
          where: { id: row.id, organizationId: ctx.organizationId },
          data: { archivedAt: new Date(), version: { increment: 1 } },
        });
        await writeAudit(tx, ctx, {
          action: 'vendor.archived',
          entityType: 'vendor',
          entityId: row.id,
          entityLabel: vendorLabel(row),
          ...(withdrawn.count > 0 ? { after: { pendingBankChangeWithdrawn: true } } : {}),
        });
      });
    },

    ...createVendorBankService(deps),
  };
}

export type VendorsService = ReturnType<typeof createVendorsService>;
