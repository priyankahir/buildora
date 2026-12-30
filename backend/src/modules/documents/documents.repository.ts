import type {
  DocumentCategory,
  DocumentDto,
  DocumentEntityType,
  UploadContentType,
} from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';

/** Database access for stored files (always inside withTenant: RLS applies). */

export const documentSelect = {
  id: true,
  organizationId: true,
  entityType: true,
  category: true,
  paymentId: true,
  vendorBillId: true,
  expenseClaimId: true,
  fileName: true,
  contentType: true,
  sizeBytes: true,
  storageKey: true,
  status: true,
  rejectionReason: true,
  uploadedByMemberId: true,
  uploadExpiresAt: true,
  createdAt: true,
  deletedAt: true,
  uploadedBy: { select: { id: true, user: { select: { fullName: true } } } },
} satisfies Prisma.DocumentSelect;

export type DocumentRow = Prisma.DocumentGetPayload<{ select: typeof documentSelect }>;

export function toDocumentDto(r: DocumentRow): DocumentDto {
  return {
    id: r.id,
    entityType: r.entityType,
    entityId: entityIdOf(r),
    category: r.category,
    fileName: r.fileName,
    contentType: r.contentType as UploadContentType,
    sizeBytes: Number(r.sizeBytes),
    status: r.status,
    rejectionReason: r.rejectionReason,
    uploadedBy: { id: r.uploadedBy.id, name: r.uploadedBy.user.fullName },
    createdAt: r.createdAt.toISOString(),
  };
}

/** Where clause for the files of one entity. */
export function entityWhere(
  organizationId: string,
  entityType: DocumentEntityType,
  entityId: string,
): Prisma.DocumentWhereInput {
  switch (entityType) {
    case 'PAYMENT':
      return { organizationId, entityType, paymentId: entityId };
    case 'VENDOR_BILL':
      return { organizationId, entityType, vendorBillId: entityId };
    case 'EXPENSE_CLAIM':
      return { organizationId, entityType, expenseClaimId: entityId };
    default:
      return { organizationId, entityType, paymentId: null };
  }
}

/** The record a file belongs to (the organization itself for the logo). */
export function entityIdOf(
  r: Pick<DocumentRow, 'paymentId' | 'vendorBillId' | 'expenseClaimId' | 'organizationId'>,
): string {
  return r.paymentId ?? r.vendorBillId ?? r.expenseClaimId ?? r.organizationId;
}

/** The FK columns to set for a new file of this entity. */
export function entityColumns(entityType: DocumentEntityType, entityId: string) {
  return {
    paymentId: entityType === 'PAYMENT' ? entityId : null,
    vendorBillId: entityType === 'VENDOR_BILL' ? entityId : null,
    expenseClaimId: entityType === 'EXPENSE_CLAIM' ? entityId : null,
  };
}

/** A document that is not deleted, locked for a change (FOR UPDATE). */
export async function lockDocument(
  tx: TenantTx,
  organizationId: string,
  documentId: string,
): Promise<DocumentRow | null> {
  await tx.$queryRaw`SELECT id FROM documents
                     WHERE id = ${documentId}::uuid AND organization_id = ${organizationId}::uuid
                     FOR UPDATE`;
  return findDocument(tx, organizationId, documentId);
}

export function findDocument(
  tx: TenantTx,
  organizationId: string,
  documentId: string,
): Promise<DocumentRow | null> {
  return tx.document.findFirst({
    where: { id: documentId, organizationId, deletedAt: null },
    select: documentSelect,
  });
}

/** Serialise uploads to one entity (quota check), keyed on the entity id. */
export async function lockEntityUploads(tx: TenantTx, entityId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`documents:${entityId}`}, 0))`;
}

/** Files that occupy a slot: AVAILABLE, or PENDING_UPLOAD still within its completion window. */
export function countOccupied(
  tx: TenantTx,
  where: Prisma.DocumentWhereInput,
  category: DocumentCategory,
  pendingSince: Date,
  includeAvailable: boolean,
): Promise<number> {
  return tx.document.count({
    where: {
      ...where,
      category,
      deletedAt: null,
      OR: [
        ...(includeAvailable ? [{ status: 'AVAILABLE' as const }] : []),
        { status: 'PENDING_UPLOAD', uploadExpiresAt: { gt: pendingSince } },
      ],
    },
  });
}

export function listAvailable(
  tx: TenantTx,
  where: Prisma.DocumentWhereInput,
  category: DocumentCategory | undefined,
): Promise<DocumentRow[]> {
  return tx.document.findMany({
    where: { ...where, status: 'AVAILABLE', deletedAt: null, ...(category ? { category } : {}) },
    select: documentSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
}
