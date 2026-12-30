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
    entityId: r.paymentId ?? r.organizationId,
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
  return entityType === 'PAYMENT'
    ? { organizationId, entityType, paymentId: entityId }
    : { organizationId, entityType, paymentId: null };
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
