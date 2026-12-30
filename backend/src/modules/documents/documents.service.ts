import { createHash } from 'node:crypto';
import {
  CATEGORY_ENTITY,
  checkUpload,
  ErrorCode,
  UPLOAD_RULES,
  type AuditEntityType,
  type DocumentDto,
  type DocumentEntityType,
  type DocumentListQuery,
  type DownloadUrlDto,
  type UploadRequestInput,
  type UploadTicketDto,
} from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { assertFinancePermission } from '../finance/receivables-common.js';
import { canSeeClaim } from '../payables/expense-claims.service.js';
import * as repo from './documents.repository.js';
import { matchesSignature, type FileScanner } from './file-checks.js';
import {
  contentDisposition,
  storageKey,
  type FileStorage,
  type FileUrlSigner,
} from './storage/index.js';

/** How long an upload ticket accepts bytes. */
export const UPLOAD_TICKET_MS = 5 * 60 * 1000;
/** Completing is still possible this long after the ticket expired (slow connections). */
export const COMPLETE_GRACE_MS = 30 * 60 * 1000;
/** Signed download links live this long. */
export const DOWNLOAD_URL_MS = 5 * 60 * 1000;

const TYPE_LABEL: Record<string, string> = {
  'application/pdf': 'PDF',
  'image/jpeg': 'JPEG image',
  'image/png': 'PNG image',
  'image/webp': 'WebP image',
};

type Need = 'view' | 'manage';

const PAYMENT_KEYS = { view: 'finance.payment.view', manage: 'finance.payment.record' } as const;
const ORGANIZATION_KEYS = { view: 'org.settings.view', manage: 'org.settings.manage' } as const;
const BILL_KEYS = { view: 'finance.bill.view', manage: 'finance.bill.create' } as const;

const forbidden = () => new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do this.');
const invalidState = (message: string) => new AppError(ErrorCode.INVALID_STATE, message);
const fileRejected = (reason: string) =>
  new AppError(ErrorCode.VALIDATION_FAILED, reason, {
    details: [{ field: 'file', message: reason }],
  });

interface EntityRef {
  auditType: AuditEntityType;
  auditId: string;
  label: string;
}

/**
 * The permission check of the record a file belongs to (docs/SECURITY.md §6): payment
 * proofs follow the payment's project (scoped finance permissions; invisible → 404,
 * visible but not allowed → 403), the logo follows the organization settings permissions.
 */
async function assertEntityAccess(
  tx: TenantTx,
  ctx: TenantContext,
  entityType: DocumentEntityType,
  entityId: string,
  need: Need,
  notFound: string,
): Promise<EntityRef> {
  if (entityType === 'PAYMENT') {
    const payment = await tx.payment.findFirst({
      where: { id: entityId, organizationId: ctx.organizationId },
      select: { projectId: true, paymentNumber: true },
    });
    if (!payment) throw new NotFoundError(notFound);
    assertFinancePermission(ctx, payment.projectId, PAYMENT_KEYS[need], notFound);
    return { auditType: 'payment', auditId: entityId, label: payment.paymentNumber };
  }
  if (entityType === 'VENDOR_BILL') {
    // Supplier's invoice copies follow the bill (organization-wide finance permissions).
    const bill = await tx.vendorBill.findFirst({
      where: { id: entityId, organizationId: ctx.organizationId },
      select: { billNumber: true },
    });
    if (!bill || !ctx.permissions.has(BILL_KEYS.view)) throw new NotFoundError(notFound);
    if (!ctx.permissions.has(BILL_KEYS[need])) throw forbidden();
    return { auditType: 'vendor_bill', auditId: entityId, label: bill.billNumber };
  }
  if (entityType === 'EXPENSE_CLAIM') {
    // Receipts follow the claim: the claimant and finance see them; only the claimant
    // adds or removes them, while the claim waits for approval.
    const claim = await tx.expenseClaim.findFirst({
      where: { id: entityId, organizationId: ctx.organizationId },
      select: { claimNumber: true, claimantMemberId: true, status: true },
    });
    if (!claim || !canSeeClaim(ctx, claim)) throw new NotFoundError(notFound);
    if (need === 'manage') {
      if (claim.claimantMemberId !== ctx.memberId) throw forbidden();
      if (claim.status !== 'PENDING_APPROVAL') {
        throw invalidState('Receipts can change only while the claim waits for approval.');
      }
    }
    return { auditType: 'expense_claim', auditId: entityId, label: claim.claimNumber };
  }
  if (entityId !== ctx.organizationId) throw new NotFoundError(notFound);
  if (!ctx.permissions.has(ORGANIZATION_KEYS[need])) throw forbidden();
  return { auditType: 'organization', auditId: entityId, label: 'Organization logo' };
}

const entityIdOf = repo.entityIdOf;

/** The upload of this member, still waiting for its bytes. */
function assertOwnPendingUpload(ctx: TenantContext, row: repo.DocumentRow): void {
  if (row.uploadedByMemberId !== ctx.memberId) {
    throw new AppError(
      ErrorCode.FORBIDDEN,
      'Only the person who started this upload can finish it.',
    );
  }
  if (row.status === 'AVAILABLE') throw invalidState('This upload is already complete.');
  if (row.status === 'REJECTED') throw invalidState('This file was rejected. Upload it again.');
}

export interface DocumentsDeps {
  prisma: PrismaClient;
  storage: FileStorage;
  scanner: FileScanner;
  signer: FileUrlSigner;
}

export function createDocumentsService({ prisma, storage, scanner, signer }: DocumentsDeps) {
  /** Mark an upload REJECTED (row kept for the uploader), drop the bytes, answer 422. */
  async function reject(ctx: TenantContext, documentId: string, reason: string): Promise<never> {
    const key = await withTenant(prisma, ctx, async (tx) => {
      const row = await repo.lockDocument(tx, ctx.organizationId, documentId);
      if (row?.status !== 'PENDING_UPLOAD') return null;
      await tx.document.update({
        where: { id: documentId },
        data: { status: 'REJECTED', rejectionReason: reason, completedAt: new Date() },
        select: { id: true },
      });
      const entity = await assertEntityAccess(
        tx,
        ctx,
        row.entityType,
        entityIdOf(row),
        'manage',
        'File not found.',
      );
      await writeAudit(tx, ctx, {
        action: 'document.rejected',
        entityType: entity.auditType,
        entityId: entity.auditId,
        entityLabel: `${entity.label} · ${row.fileName}`,
        after: { documentId, category: row.category, fileName: row.fileName, reason },
      });
      return row.storageKey;
    });
    if (key) await storage.remove(key);
    throw fileRejected(reason);
  }

  return {
    /** POST /documents/upload-url — a PENDING_UPLOAD row and a 5-minute upload ticket. */
    async requestUpload(ctx: TenantContext, input: UploadRequestInput): Promise<UploadTicketDto> {
      const problem = checkUpload(input.category, {
        name: input.fileName,
        type: input.contentType,
        size: input.sizeBytes,
      });
      if (problem) {
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
          details: [{ field: 'file', message: problem }],
        });
      }
      const entityType = CATEGORY_ENTITY[input.category];
      const entityId = entityType === 'ORGANIZATION' ? ctx.organizationId : input.entityId;
      if (!entityId) {
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
          details: [{ field: 'entityId', message: 'Choose the record this file belongs to' }],
        });
      }
      const rule = UPLOAD_RULES[input.category];
      const documentId = uuidv7();
      const key = storageKey(ctx.organizationId, input.category, entityId, documentId);
      const expiresAt = new Date(Date.now() + UPLOAD_TICKET_MS);

      await withTenant(prisma, ctx, async (tx) => {
        await assertEntityAccess(tx, ctx, entityType, entityId, 'manage', 'Payment not found.');
        await repo.lockEntityUploads(tx, entityId);
        // A replaceable file (the logo) does not count its current version: completing the
        // new one replaces it.
        const replaces = input.category === 'ORGANIZATION_LOGO';
        const occupied = await repo.countOccupied(
          tx,
          repo.entityWhere(ctx.organizationId, entityType, entityId),
          input.category,
          new Date(Date.now() - COMPLETE_GRACE_MS),
          !replaces,
        );
        if (occupied >= rule.maxPerEntity) {
          throw invalidState(
            replaces
              ? 'Another logo upload is in progress. Try again in a few minutes.'
              : `This record already has the maximum of ${rule.maxPerEntity} files. Delete one first.`,
          );
        }
        await tx.document.create({
          data: {
            id: documentId,
            organizationId: ctx.organizationId,
            entityType,
            category: input.category,
            ...repo.entityColumns(entityType, entityId),
            fileName: input.fileName,
            contentType: input.contentType,
            sizeBytes: BigInt(input.sizeBytes),
            storageKey: key,
            uploadedByMemberId: ctx.memberId,
            uploadExpiresAt: expiresAt,
          },
          select: { id: true },
        });
      });

      const target = await storage.uploadTarget({
        documentId,
        key,
        contentType: input.contentType,
        sizeBytes: input.sizeBytes,
        expiresAt,
      });
      return { documentId, ...target, expiresAt: expiresAt.toISOString() };
    },

    /**
     * Local driver: checks before reading a PUT body (uploader, ticket still valid, the
     * declared Content-Type). Returns the exact number of bytes expected.
     */
    async beginContent(
      ctx: TenantContext,
      documentId: string,
      contentType: string | undefined,
    ): Promise<{ sizeBytes: number }> {
      if (storage.driver !== 'local')
        throw new NotFoundError('Upload the file directly to storage.');
      return withTenant(prisma, ctx, async (tx) => {
        const row = await repo.findDocument(tx, ctx.organizationId, documentId);
        if (!row) throw new NotFoundError('File not found.');
        await assertEntityAccess(
          tx,
          ctx,
          row.entityType,
          entityIdOf(row),
          'manage',
          'File not found.',
        );
        assertOwnPendingUpload(ctx, row);
        if (row.uploadExpiresAt.getTime() <= Date.now()) {
          throw invalidState('This upload link has expired. Start the upload again.');
        }
        const mediaType = contentType?.split(';')[0]?.trim().toLowerCase();
        if (mediaType !== row.contentType) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
            details: [{ field: 'Content-Type', message: `Send the file as ${row.contentType}` }],
          });
        }
        return { sizeBytes: Number(row.sizeBytes) };
      });
    },

    /** Local driver: store the bytes of a PUT (exactly the declared size). */
    async storeContent(ctx: TenantContext, documentId: string, body: Buffer): Promise<void> {
      const key = await withTenant(prisma, ctx, async (tx) => {
        const row = await repo.findDocument(tx, ctx.organizationId, documentId);
        if (!row) throw new NotFoundError('File not found.');
        assertOwnPendingUpload(ctx, row);
        if (body.length !== Number(row.sizeBytes)) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
            details: [
              { field: 'file', message: 'The file size does not match the declared size.' },
            ],
          });
        }
        return row.storageKey;
      });
      await storage.put(key, body, 'application/octet-stream');
    },

    /**
     * POST /documents/{id}/complete — verify the stored object (exists, exact size, magic
     * bytes, scanner) and make it AVAILABLE. A new logo replaces the previous one.
     */
    async complete(ctx: TenantContext, documentId: string): Promise<DocumentDto> {
      const pending = await withTenant(prisma, ctx, async (tx) => {
        const row = await repo.findDocument(tx, ctx.organizationId, documentId);
        if (!row) throw new NotFoundError('File not found.');
        await assertEntityAccess(
          tx,
          ctx,
          row.entityType,
          entityIdOf(row),
          'manage',
          'File not found.',
        );
        assertOwnPendingUpload(ctx, row);
        return row;
      });
      if (pending.uploadExpiresAt.getTime() + COMPLETE_GRACE_MS <= Date.now()) {
        return reject(ctx, documentId, 'The upload took too long. Please upload the file again.');
      }
      const info = await storage.stat(pending.storageKey);
      if (!info) return reject(ctx, documentId, 'The file did not arrive. Please upload it again.');
      if (info.size !== Number(pending.sizeBytes)) {
        return reject(ctx, documentId, 'The uploaded file size does not match the declared size.');
      }
      const bytes = await storage.read(pending.storageKey);
      if (!bytes || bytes.length !== Number(pending.sizeBytes)) {
        return reject(ctx, documentId, 'The uploaded file size does not match the declared size.');
      }
      if (!matchesSignature(pending.contentType, bytes)) {
        const label = TYPE_LABEL[pending.contentType] ?? pending.contentType;
        return reject(ctx, documentId, `The file content is not a valid ${label}.`);
      }
      const verdict = await scanner.scan({ bytes, contentType: pending.contentType });
      if (!verdict.clean) return reject(ctx, documentId, verdict.reason);
      const sha256 = createHash('sha256').update(bytes).digest('hex');

      return withTenant(prisma, ctx, async (tx) => {
        const entityId = entityIdOf(pending);
        await repo.lockEntityUploads(tx, entityId);
        const row = await repo.lockDocument(tx, ctx.organizationId, documentId);
        if (!row) throw new NotFoundError('File not found.');
        assertOwnPendingUpload(ctx, row);
        const entity = await assertEntityAccess(
          tx,
          ctx,
          row.entityType,
          entityId,
          'manage',
          'File not found.',
        );
        const now = new Date();
        let replaced: string | null = null;
        if (row.category === 'ORGANIZATION_LOGO') {
          const previous = await tx.document.findMany({
            where: {
              organizationId: ctx.organizationId,
              category: 'ORGANIZATION_LOGO',
              status: 'AVAILABLE',
              deletedAt: null,
            },
            select: { id: true, fileName: true },
          });
          replaced = previous.map((p) => p.fileName).join(', ') || null;
          await tx.document.updateMany({
            where: { id: { in: previous.map((p) => p.id) }, organizationId: ctx.organizationId },
            data: { deletedAt: now, deletedByMemberId: ctx.memberId },
          });
        }
        await tx.document.update({
          where: { id: documentId },
          data: { status: 'AVAILABLE', sha256, completedAt: now },
          select: { id: true },
        });
        if (row.category === 'ORGANIZATION_LOGO') {
          await tx.organizationProfile.upsert({
            where: { organizationId: ctx.organizationId },
            create: { organizationId: ctx.organizationId, logoDocumentId: documentId },
            update: { logoDocumentId: documentId },
            select: { organizationId: true },
          });
        }
        await writeAudit(tx, ctx, {
          action: 'document.uploaded',
          entityType: entity.auditType,
          entityId: entity.auditId,
          entityLabel: `${entity.label} · ${row.fileName}`,
          after: {
            documentId,
            category: row.category,
            fileName: row.fileName,
            contentType: row.contentType,
            sizeBytes: Number(row.sizeBytes),
            sha256,
            ...(replaced ? { replaced } : {}),
          },
        });
        const done = await repo.findDocument(tx, ctx.organizationId, documentId);
        if (!done) throw new NotFoundError('File not found.');
        return repo.toDocumentDto(done);
      });
    },

    /** GET /documents — AVAILABLE files of one record, newest first. */
    async list(ctx: TenantContext, query: DocumentListQuery): Promise<DocumentDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        const notFound = query.entityType === 'PAYMENT' ? 'Payment not found.' : 'Not found.';
        await assertEntityAccess(tx, ctx, query.entityType, query.entityId, 'view', notFound);
        const rows = await repo.listAvailable(
          tx,
          repo.entityWhere(ctx.organizationId, query.entityType, query.entityId),
          query.category,
        );
        return rows.map(repo.toDocumentDto);
      });
    },

    /** GET /documents/{id}/download-url — a 5-minute link, after the record's view check. */
    async downloadUrl(
      ctx: TenantContext,
      documentId: string,
      inline: boolean,
    ): Promise<DownloadUrlDto> {
      const row = await withTenant(prisma, ctx, async (tx) => {
        const doc = await repo.findDocument(tx, ctx.organizationId, documentId);
        if (!doc) throw new NotFoundError('File not found.');
        await assertEntityAccess(
          tx,
          ctx,
          doc.entityType,
          entityIdOf(doc),
          'view',
          'File not found.',
        );
        if (doc.status !== 'AVAILABLE') throw new NotFoundError('File not found.');
        return doc;
      });
      const expiresAt = new Date(Date.now() + DOWNLOAD_URL_MS);
      const url = await storage.downloadUrl({
        key: row.storageKey,
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        documentId: row.id,
        fileName: row.fileName,
        contentType: row.contentType,
        inline: inline && row.contentType.startsWith('image/'),
        expiresAt,
      });
      return { url, expiresAt: expiresAt.toISOString() };
    },

    /** DELETE /documents/{id} — soft delete (the bytes are removed by a retention job later). */
    async remove(ctx: TenantContext, documentId: string): Promise<void> {
      await withTenant(prisma, ctx, async (tx) => {
        const row = await repo.lockDocument(tx, ctx.organizationId, documentId);
        if (!row) throw new NotFoundError('File not found.');
        const entity = await assertEntityAccess(
          tx,
          ctx,
          row.entityType,
          entityIdOf(row),
          'manage',
          'File not found.',
        );
        await tx.document.update({
          where: { id: documentId },
          data: { deletedAt: new Date(), deletedByMemberId: ctx.memberId },
          select: { id: true },
        });
        if (row.category === 'ORGANIZATION_LOGO') {
          await tx.organizationProfile.updateMany({
            where: { organizationId: ctx.organizationId, logoDocumentId: documentId },
            data: { logoDocumentId: null },
          });
        }
        await writeAudit(tx, ctx, {
          action: 'document.deleted',
          entityType: entity.auditType,
          entityId: entity.auditId,
          entityLabel: `${entity.label} · ${row.fileName}`,
          before: {
            documentId,
            category: row.category,
            fileName: row.fileName,
            status: row.status,
          },
        });
      });
    },

    /**
     * GET /api/v1/files/{token} (local driver, no session): the token is verified, then the
     * row is re-read INSIDE the token's organization (RLS on) — a deleted or replaced file is
     * never served, even with a still-valid link.
     */
    async serveFile(
      token: string,
      inline: boolean,
    ): Promise<{ body: Buffer; contentType: string; disposition: string } | null> {
      if (storage.driver !== 'local') return null;
      const t = signer.verify(token);
      if (!t) return null;
      const row = await withTenant(prisma, { organizationId: t.o, userId: t.u }, (tx) =>
        tx.document.findFirst({
          where: {
            id: t.d,
            organizationId: t.o,
            storageKey: t.k,
            status: 'AVAILABLE',
            deletedAt: null,
          },
          select: { fileName: true, contentType: true },
        }),
      );
      if (!row) return null;
      const body = await storage.read(t.k);
      if (!body) return null;
      return {
        body,
        contentType: row.contentType,
        disposition: contentDisposition(
          row.fileName,
          inline && row.contentType.startsWith('image/'),
        ),
      };
    },

    /** The bytes of a stored file (letterhead logo for PDFs); null when missing. */
    readObject(key: string): Promise<Buffer | null> {
      return storage.read(key);
    },
  };
}

export type DocumentsService = ReturnType<typeof createDocumentsService>;
