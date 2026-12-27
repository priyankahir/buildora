import { ErrorCode, type LeadSourceDto, type LeadSourceInput } from '@buildora/shared';
import { isUniqueViolation } from '../../database/errors.js';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { diffFields, writeAudit } from '../audit/audit.writer.js';
import { lockOrganization } from '../authz/grant-guards.js';

const sourceSelect = { id: true, name: true, isActive: true, sortOrder: true } as const;
/** An organization never needs more; keeps the picker list bounded. */
const MAX_SOURCES = 200;

function nameTaken(): AppError {
  return new AppError(ErrorCode.CONFLICT, 'A lead source with this name already exists.', {
    details: [{ field: 'name', message: 'Already used by another source' }],
  });
}

/**
 * Names are unique per organization ignoring case ("Walk-in" = "walk-in"). The unique
 * index is case-sensitive, so the check runs under the organization lock: two admins
 * adding "Website" and "website" at the same moment cannot both succeed.
 */
async function assertNameFree(
  tx: TenantTx,
  ctx: TenantContext,
  name: string,
  exceptId?: string,
): Promise<void> {
  await lockOrganization(tx, ctx.organizationId);
  const clash = await tx.leadSource.findFirst({
    where: {
      organizationId: ctx.organizationId,
      name: { equals: name, mode: 'insensitive' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (clash) throw nameTaken();
}

/** Lead sources (Walk-in, Website, Referral …): organization-configurable, never deleted. */
export function createLeadSourcesService(prisma: PrismaClient) {
  return {
    /** Active and inactive (the UI offers only active ones for new leads). */
    async list(ctx: TenantContext): Promise<LeadSourceDto[]> {
      return withTenant(prisma, ctx, (tx) =>
        tx.leadSource.findMany({
          where: { organizationId: ctx.organizationId },
          select: sourceSelect,
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          take: MAX_SOURCES,
        }),
      );
    },

    /** Organization-wide `crm.settings.manage` (route guard). */
    async create(ctx: TenantContext, input: LeadSourceInput): Promise<LeadSourceDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          await assertNameFree(tx, ctx, input.name);
          const row = await tx.leadSource.create({
            data: {
              id: uuidv7(),
              organizationId: ctx.organizationId,
              name: input.name,
              isActive: input.isActive,
              sortOrder: input.sortOrder,
            },
            select: sourceSelect,
          });
          await writeAudit(tx, ctx, {
            action: 'lead_source.created',
            entityType: 'lead_source',
            entityId: row.id,
            entityLabel: row.name,
            after: { name: row.name, isActive: row.isActive, sortOrder: row.sortOrder },
          });
          return row;
        });
      } catch (err) {
        if (isUniqueViolation(err, 'name')) throw nameTaken();
        throw err;
      }
    },

    /** Rename, reorder, (de)activate. Leads keep a source that is later deactivated. */
    async update(
      ctx: TenantContext,
      sourceId: string,
      input: LeadSourceInput,
    ): Promise<LeadSourceDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const before = await tx.leadSource.findFirst({
            where: { id: sourceId, organizationId: ctx.organizationId },
            select: sourceSelect,
          });
          if (!before) throw new NotFoundError('Lead source not found.');
          if (input.name !== before.name) await assertNameFree(tx, ctx, input.name, before.id);
          const after = await tx.leadSource.update({
            where: { id: before.id },
            data: { name: input.name, isActive: input.isActive, sortOrder: input.sortOrder },
            select: sourceSelect,
          });
          const changes = diffFields(
            { name: before.name, isActive: before.isActive, sortOrder: before.sortOrder },
            { name: after.name, isActive: after.isActive, sortOrder: after.sortOrder },
          );
          if (changes) {
            await writeAudit(tx, ctx, {
              action: 'lead_source.updated',
              entityType: 'lead_source',
              entityId: after.id,
              entityLabel: after.name,
              ...changes,
            });
          }
          return after;
        });
      } catch (err) {
        if (isUniqueViolation(err, 'name')) throw nameTaken();
        throw err;
      }
    },
  };
}
