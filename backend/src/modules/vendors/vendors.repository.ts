import type { VendorListQuery } from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { memberRefSelect } from '../customers/customers.repository.js';

/**
 * Vendor and bank account queries. Every function takes a `TenantTx` (RLS active) AND
 * filters by organization explicitly: two independent layers keep other organizations'
 * rows out.
 */

/** Bank account as readers see it: masked (never the encrypted number). */
export const bankAccountSelect = {
  id: true,
  accountHolderName: true,
  bankName: true,
  branch: true,
  ifsc: true,
  accountLast4: true,
  status: true,
  requestedAt: true,
  decidedAt: true,
  rejectionReason: true,
  version: true,
  requestedByMemberId: true,
  requestedBy: { select: memberRefSelect },
  decidedBy: { select: memberRefSelect },
} as const satisfies Prisma.VendorBankAccountSelect;

export type BankAccountRow = Prisma.VendorBankAccountGetPayload<{
  select: typeof bankAccountSelect;
}>;

export const vendorSelect = {
  id: true,
  vendorCode: true,
  name: true,
  legalName: true,
  isSupplier: true,
  isContractor: true,
  category: true,
  gstin: true,
  pan: true,
  contactName: true,
  phone: true,
  email: true,
  addressLine: true,
  city: true,
  state: true,
  pincode: true,
  paymentTermsDays: true,
  notes: true,
  archivedAt: true,
  version: true,
  createdAt: true,
  createdBy: { select: memberRefSelect },
  // Only the active and the waiting account (at most one each, unique indexes).
  bankAccounts: {
    where: { status: { in: ['ACTIVE', 'PENDING'] } },
    select: { status: true, bankName: true, ifsc: true, accountLast4: true },
  },
} as const satisfies Prisma.VendorSelect;

export type VendorRow = Prisma.VendorGetPayload<{ select: typeof vendorSelect }>;

export function findVendor(tx: TenantTx, organizationId: string, vendorId: string) {
  return tx.vendor.findFirst({ where: { id: vendorId, organizationId }, select: vendorSelect });
}

/**
 * Row lock on the vendor until the transaction ends. Every change to a vendor or its bank
 * accounts takes it first, so state checks (archived? a change already waiting?) cannot
 * be overtaken by a concurrent change between the check and the write.
 */
export async function lockVendor(
  tx: TenantTx,
  organizationId: string,
  vendorId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM vendors
                     WHERE id = ${vendorId}::uuid AND organization_id = ${organizationId}::uuid
                     FOR UPDATE`;
}

/** Text search on name, code, legal name, GSTIN, contact person and category. */
function vendorSearchWhere(q: string): Prisma.VendorWhereInput {
  const contains = { contains: q, mode: 'insensitive' as const };
  return {
    OR: [
      { name: contains },
      { vendorCode: contains },
      { legalName: contains },
      { gstin: { contains: q.toUpperCase() } },
      { contactName: contains },
      { category: contains },
    ],
  };
}

/** Newest first (UUIDv7 ids are time-ordered); one extra row tells whether more exist. */
export function listVendors(
  tx: TenantTx,
  organizationId: string,
  query: VendorListQuery,
  visibility: Prisma.VendorWhereInput,
) {
  const and: Prisma.VendorWhereInput[] = [visibility];
  if (query.kind === 'SUPPLIER') and.push({ isSupplier: true });
  if (query.kind === 'CONTRACTOR') and.push({ isContractor: true });
  if (query.q) and.push(vendorSearchWhere(query.q));
  if (query.bankPending) and.push({ bankAccounts: { some: { status: 'PENDING' } } });
  return tx.vendor.findMany({
    where: {
      organizationId,
      ...(query.includeArchived ? {} : { archivedAt: null }),
      AND: and,
      // Keyset on the time-ordered id (not Prisma's row cursor).
      ...(query.cursor ? { id: { lt: query.cursor } } : {}),
    },
    select: vendorSelect,
    take: query.pageSize + 1,
    orderBy: { id: 'desc' },
  });
}

/** An active vendor with this GSTIN (other than `excludeVendorId`). */
export function findActiveVendorByGstin(
  tx: TenantTx,
  organizationId: string,
  gstin: string,
  excludeVendorId?: string,
) {
  return tx.vendor.findFirst({
    where: {
      organizationId,
      gstin,
      archivedAt: null,
      ...(excludeVendorId ? { id: { not: excludeVendorId } } : {}),
    },
    select: { id: true, vendorCode: true, name: true, isSupplier: true, isContractor: true },
  });
}

/** Every bank account of a vendor, newest first (history included). */
export function listBankAccounts(tx: TenantTx, organizationId: string, vendorId: string) {
  return tx.vendorBankAccount.findMany({
    where: { organizationId, vendorId },
    select: bankAccountSelect,
    orderBy: { id: 'desc' },
    take: 50,
  });
}

export function findBankAccount(
  tx: TenantTx,
  organizationId: string,
  vendorId: string,
  bankAccountId: string,
) {
  return tx.vendorBankAccount.findFirst({
    where: { id: bankAccountId, organizationId, vendorId },
    select: bankAccountSelect,
  });
}

/** The encrypted number of one account: only for the audited reveal, never for responses. */
export function findBankAccountSecret(
  tx: TenantTx,
  organizationId: string,
  vendorId: string,
  bankAccountId: string,
) {
  return tx.vendorBankAccount.findFirst({
    where: { id: bankAccountId, organizationId, vendorId },
    select: { id: true, accountLast4: true, accountEncrypted: true, status: true },
  });
}
