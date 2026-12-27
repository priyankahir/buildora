import type { CustomerListQuery } from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { customerSearchWhere } from './customer-search.js';

/**
 * Customer and KYC queries. Every function takes a `TenantTx` (RLS active) AND filters by
 * organization explicitly: two independent layers keep other organizations' rows out.
 */

/** A member as shown next to a record (creator, verifier). */
export const memberRefSelect = {
  id: true,
  user: { select: { fullName: true } },
} as const satisfies Prisma.OrganizationMemberSelect;

export const customerSelect = {
  id: true,
  customerCode: true,
  fullName: true,
  phone: true,
  alternatePhone: true,
  email: true,
  dateOfBirth: true,
  occupation: true,
  addressLine: true,
  city: true,
  state: true,
  pincode: true,
  notes: true,
  archivedAt: true,
  version: true,
  createdAt: true,
  createdBy: { select: memberRefSelect },
  kyc: { select: { status: true } },
} as const satisfies Prisma.CustomerSelect;

export type CustomerRow = Prisma.CustomerGetPayload<{ select: typeof customerSelect }>;

/** KYC as shown to readers: masked values only (never the encrypted PAN). */
export const kycSelect = {
  id: true,
  status: true,
  panMasked: true,
  aadhaarLast4: true,
  rejectionReason: true,
  verifiedAt: true,
  version: true,
  updatedAt: true,
  verifiedBy: { select: memberRefSelect },
} as const satisfies Prisma.CustomerKycSelect;

export type KycRow = Prisma.CustomerKycGetPayload<{ select: typeof kycSelect }>;

export function findCustomer(tx: TenantTx, organizationId: string, customerId: string) {
  return tx.customer.findFirst({
    where: { id: customerId, organizationId },
    select: customerSelect,
  });
}

/**
 * Row lock on the customer until the transaction ends. Every change to a customer or its
 * KYC takes it first, so state checks (archived? KYC exists?) cannot be overtaken by a
 * concurrent change between the check and the write.
 */
export async function lockCustomer(
  tx: TenantTx,
  organizationId: string,
  customerId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM customers
                     WHERE id = ${customerId}::uuid AND organization_id = ${organizationId}::uuid
                     FOR UPDATE`;
}

/** Newest first (UUIDv7 ids are time-ordered); one extra row tells whether more exist. */
export function listCustomers(tx: TenantTx, organizationId: string, query: CustomerListQuery) {
  const where: Prisma.CustomerWhereInput = {
    organizationId,
    ...(query.includeArchived ? {} : { archivedAt: null }),
    ...(query.kycStatus?.length ? { kyc: { is: { status: { in: query.kycStatus } } } } : {}),
    ...(query.q ? { AND: [customerSearchWhere(query.q)] } : {}),
    // Keyset on the time-ordered id (not Prisma's row cursor): the page stays correct
    // even when the cursor row was archived or filtered out after the previous page.
    ...(query.cursor ? { id: { lt: query.cursor } } : {}),
  };
  return tx.customer.findMany({
    where,
    select: customerSelect,
    take: query.pageSize + 1,
    orderBy: { id: 'desc' },
  });
}

/** Active customers with the same normalised phone or email (both columns are indexed). */
export function findDuplicateCustomers(
  tx: TenantTx,
  organizationId: string,
  match: { phoneNormalized: string | null; emailNormalized: string | null },
  options: { excludeCustomerId?: string | undefined; limit: number },
) {
  const or: Prisma.CustomerWhereInput[] = [];
  if (match.phoneNormalized) or.push({ phoneNormalized: match.phoneNormalized });
  if (match.emailNormalized) or.push({ emailNormalized: match.emailNormalized });
  if (or.length === 0) return Promise.resolve([]);
  return tx.customer.findMany({
    where: {
      organizationId,
      archivedAt: null,
      OR: or,
      ...(options.excludeCustomerId ? { id: { not: options.excludeCustomerId } } : {}),
    },
    select: {
      id: true,
      customerCode: true,
      fullName: true,
      phoneNormalized: true,
      emailNormalized: true,
    },
    orderBy: { id: 'desc' },
    take: options.limit,
  });
}

/** Leads converted to (or linked with) the customer, newest first; deleted leads excluded. */
export function findLinkedLeads(
  tx: TenantTx,
  organizationId: string,
  customerId: string,
  limit: number,
) {
  return tx.lead.findMany({
    where: { organizationId, customerId, deletedAt: null },
    select: {
      id: true,
      fullName: true,
      status: true,
      projectId: true,
      assignedMemberId: true,
      createdByMemberId: true,
      project: { select: { name: true } },
    },
    orderBy: { id: 'desc' },
    take: limit,
  });
}

export function findKyc(tx: TenantTx, organizationId: string, customerId: string) {
  return tx.customerKyc.findFirst({
    where: { organizationId, customerId },
    select: kycSelect,
  });
}

/**
 * The KYC row INCLUDING the encrypted PAN. Only for deciding whether a newly entered
 * PAN differs from the stored one, and for the audited reveal — never for responses.
 */
export function findKycSecrets(tx: TenantTx, organizationId: string, customerId: string) {
  return tx.customerKyc.findFirst({
    where: { organizationId, customerId },
    select: {
      id: true,
      status: true,
      version: true,
      panMasked: true,
      panEncrypted: true,
      aadhaarLast4: true,
    },
  });
}
