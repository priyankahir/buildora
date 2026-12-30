import type { OrganizationProfileDto, OrganizationProfileInput } from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit, type AuditFields } from '../audit/audit.writer.js';
import { documentSelect, toDocumentDto } from '../documents/documents.repository.js';
import { versionConflict } from '../projects/projects.service.js';

/**
 * The organization letterhead (Phase 6.5): address, contact, RERA number, bank details and
 * the footer printed on every PDF. One row per organization, created on the first save (or
 * by the first logo upload, at version 0). Saves use optimistic locking on `version`.
 */

const FIELDS = [
  'addressLine',
  'city',
  'state',
  'pincode',
  'phone',
  'email',
  'website',
  'reraNumber',
  'bankAccountName',
  'bankName',
  'bankAccountNumber',
  'bankIfsc',
  'bankBranch',
  'letterFooter',
] as const satisfies readonly (keyof OrganizationProfileInput)[];

type ProfileFields = Record<(typeof FIELDS)[number], string | null>;

const EMPTY: ProfileFields = Object.fromEntries(FIELDS.map((f) => [f, null])) as ProfileFields;

async function readProfile(tx: TenantTx, organizationId: string): Promise<OrganizationProfileDto> {
  const row = await tx.organizationProfile.findFirst({
    where: { organizationId },
    select: {
      addressLine: true,
      city: true,
      state: true,
      pincode: true,
      phone: true,
      email: true,
      website: true,
      reraNumber: true,
      bankAccountName: true,
      bankName: true,
      bankAccountNumber: true,
      bankIfsc: true,
      bankBranch: true,
      letterFooter: true,
      version: true,
      logo: { select: documentSelect },
    },
  });
  if (!row) return { ...EMPTY, logo: null, version: 0 };
  const { logo, version, ...fields } = row;
  return {
    ...fields,
    logo: logo && logo.status === 'AVAILABLE' && !logo.deletedAt ? toDocumentDto(logo) : null,
    version,
  };
}

export function createOrganizationProfileService(prisma: PrismaClient) {
  return {
    /** GET /organization/profile */
    get(ctx: TenantContext): Promise<OrganizationProfileDto> {
      return withTenant(prisma, ctx, (tx) => readProfile(tx, ctx.organizationId));
    },

    /** PUT /organization/profile — every field at once; `version` is the one last read. */
    update(ctx: TenantContext, input: OrganizationProfileInput): Promise<OrganizationProfileDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const before = await readProfile(tx, ctx.organizationId);
        const data = Object.fromEntries(FIELDS.map((f) => [f, input[f] ?? null])) as ProfileFields;
        const exists = await tx.organizationProfile.count({
          where: { organizationId: ctx.organizationId },
        });
        if (exists === 0) {
          if (input.version !== 0) throw versionConflict();
          await tx.organizationProfile.create({
            data: { organizationId: ctx.organizationId, ...data, version: 1 },
            select: { organizationId: true },
          });
        } else {
          const { count } = await tx.organizationProfile.updateMany({
            where: { organizationId: ctx.organizationId, version: input.version },
            data: { ...data, version: { increment: 1 } },
          });
          if (count === 0) throw versionConflict();
        }
        // The organization's own business details (no personal data, no secrets).
        const changedBefore: AuditFields = {};
        const changedAfter: AuditFields = {};
        for (const f of FIELDS) {
          if (before[f] === data[f]) continue;
          changedBefore[f] = before[f];
          changedAfter[f] = data[f];
        }
        if (Object.keys(changedAfter).length > 0) {
          await writeAudit(tx, ctx, {
            action: 'organization.profile_updated',
            entityType: 'organization',
            entityId: ctx.organizationId,
            entityLabel: 'Letterhead & bank details',
            before: changedBefore,
            after: changedAfter,
          });
        }
        return readProfile(tx, ctx.organizationId);
      });
    },
  };
}

export type OrganizationProfileService = ReturnType<typeof createOrganizationProfileService>;
