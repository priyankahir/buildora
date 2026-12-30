import {
  BOOKING_CONTROLLED_STATUSES,
  ErrorCode,
  UNIT_STATUSES,
  type CursorPageMeta,
  type ProjectDto,
  type ProjectInput,
  type ProjectListQuery,
  type ProjectUpdateInput,
  type UnitStatusCounts,
} from '@buildora/shared';
import { isUniqueViolation } from '../../database/errors.js';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { diffFields, writeAudit } from '../audit/audit.writer.js';
import { lockOrganization } from '../authz/grant-guards.js';
import {
  assertProjectPermission,
  hasProjectPermission,
  projectsWith,
} from '../authz/project-access.js';

const projectSelect = {
  id: true,
  code: true,
  name: true,
  projectType: true,
  status: true,
  addressLine: true,
  city: true,
  state: true,
  pincode: true,
  reraNumber: true,
  launchDate: true,
  expectedCompletionDate: true,
  description: true,
  archivedAt: true,
  version: true,
  createdAt: true,
} as const;

type ProjectRow = {
  id: string;
  code: string;
  name: string;
  projectType: ProjectDto['projectType'];
  status: ProjectDto['status'];
  addressLine: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  reraNumber: string | null;
  launchDate: Date | null;
  expectedCompletionDate: Date | null;
  description: string | null;
  archivedAt: Date | null;
  version: number;
  createdAt: Date;
};

const toDate = (v: string | null | undefined) => (v ? new Date(`${v}T00:00:00.000Z`) : null);
const fromDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const emptyCounts = (): UnitStatusCounts =>
  Object.fromEntries(UNIT_STATUSES.map((s) => [s, 0])) as UnitStatusCounts;

function toProjectDto(
  row: ProjectRow,
  counts: UnitStatusCounts,
  buildingCount: number,
): ProjectDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    projectType: row.projectType,
    status: row.status,
    addressLine: row.addressLine,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    reraNumber: row.reraNumber,
    launchDate: fromDate(row.launchDate),
    expectedCompletionDate: fromDate(row.expectedCompletionDate),
    description: row.description,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    unitCounts: counts,
    buildingCount,
  };
}

/** Unit counts per status and building counts, for a set of projects. */
async function loadStats(tx: TenantTx, organizationId: string, projectIds: string[]) {
  // One transaction = one connection: queries run one after another (never Promise.all).
  const units = await tx.propertyUnit.groupBy({
    by: ['projectId', 'status'],
    where: { organizationId, projectId: { in: projectIds } },
    _count: { _all: true },
  });
  const buildings = await tx.building.groupBy({
    by: ['projectId'],
    where: { organizationId, projectId: { in: projectIds } },
    _count: { _all: true },
  });
  const counts = new Map<string, UnitStatusCounts>();
  for (const row of units) {
    const c = counts.get(row.projectId) ?? emptyCounts();
    c[row.status] = row._count._all;
    counts.set(row.projectId, c);
  }
  const buildingCounts = new Map(buildings.map((b) => [b.projectId, b._count._all]));
  return {
    counts: (id: string) => counts.get(id) ?? emptyCounts(),
    buildings: (id: string) => buildingCounts.get(id) ?? 0,
  };
}

function data(input: ProjectInput) {
  return {
    name: input.name,
    code: input.code,
    projectType: input.projectType,
    status: input.status,
    addressLine: input.addressLine ?? null,
    city: input.city ?? null,
    state: input.state ?? null,
    pincode: input.pincode ?? null,
    reraNumber: input.reraNumber ?? null,
    launchDate: toDate(input.launchDate),
    expectedCompletionDate: toDate(input.expectedCompletionDate),
    description: input.description ?? null,
  };
}

const auditFields = (r: ProjectRow) => ({
  name: r.name,
  code: r.code,
  projectType: r.projectType,
  status: r.status,
  city: r.city,
  state: r.state,
  reraNumber: r.reraNumber,
  launchDate: fromDate(r.launchDate),
  expectedCompletionDate: fromDate(r.expectedCompletionDate),
});

/** Every editable field, so that no edit (address, PIN, description …) goes unrecorded. */
const updateAuditFields = (r: ProjectRow) => ({
  ...auditFields(r),
  addressLine: r.addressLine,
  pincode: r.pincode,
  description: r.description,
});

function codeTaken(err: unknown): never {
  if (isUniqueViolation(err, 'code')) {
    throw new AppError(ErrorCode.CONFLICT, 'Another project already uses this code.', {
      details: [{ field: 'code', message: 'Already used by another project' }],
    });
  }
  throw err;
}

/** Load a project the member may see, or 404 (also for other organizations' ids). */
export async function loadVisibleProject(tx: TenantTx, ctx: TenantContext, projectId: string) {
  const row = await tx.project.findFirst({
    where: { id: projectId, organizationId: ctx.organizationId },
    select: projectSelect,
  });
  if (!row || !hasProjectPermission(ctx, row.id, 'project.view')) {
    throw new NotFoundError('Project not found.');
  }
  return row;
}

export function assertNotArchived(row: { archivedAt: Date | null }): void {
  if (row.archivedAt) {
    throw new AppError(ErrorCode.INVALID_STATE, 'This project is archived and cannot be changed.');
  }
}

export function createProjectsService(prisma: PrismaClient) {
  return {
    /** Projects the member may see (all, or only those granted to them). */
    async list(
      ctx: TenantContext,
      query: ProjectListQuery,
    ): Promise<{ items: ProjectDto[]; meta: CursorPageMeta }> {
      const visible = projectsWith(ctx, 'project.view');
      return withTenant(prisma, ctx, async (tx) => {
        const rows = await tx.project.findMany({
          where: {
            organizationId: ctx.organizationId,
            ...(visible === 'all' ? {} : { id: { in: visible } }),
            ...(query.includeArchived ? {} : { archivedAt: null }),
            ...(query.status ? { status: query.status } : {}),
            ...(query.q
              ? {
                  OR: [
                    { name: { contains: query.q, mode: 'insensitive' as const } },
                    { code: { contains: query.q, mode: 'insensitive' as const } },
                    { city: { contains: query.q, mode: 'insensitive' as const } },
                  ],
                }
              : {}),
          },
          select: projectSelect,
          take: query.pageSize + 1,
          ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
          orderBy: { id: 'asc' },
        });
        const page = toCursorPage(rows, query);
        const stats = await loadStats(
          tx,
          ctx.organizationId,
          page.items.map((p) => p.id),
        );
        return {
          meta: page.meta,
          items: page.items.map((p) => toProjectDto(p, stats.counts(p.id), stats.buildings(p.id))),
        };
      });
    },

    async get(ctx: TenantContext, projectId: string): Promise<ProjectDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await loadVisibleProject(tx, ctx, projectId);
        const stats = await loadStats(tx, ctx.organizationId, [row.id]);
        return toProjectDto(row, stats.counts(row.id), stats.buildings(row.id));
      });
    },

    /** Organization-wide `project.create` is required (checked by the route). */
    async create(ctx: TenantContext, input: ProjectInput): Promise<ProjectDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          await lockOrganization(tx, ctx.organizationId);
          const subscription = await tx.organizationSubscription.findFirst({
            where: { organizationId: ctx.organizationId },
            select: { plan: { select: { maxProjects: true, name: true } } },
          });
          const max = subscription?.plan.maxProjects ?? null;
          if (max !== null) {
            const active = await tx.project.count({
              where: { organizationId: ctx.organizationId, archivedAt: null },
            });
            if (active >= max) {
              throw new AppError(
                ErrorCode.PLAN_LIMIT_REACHED,
                `Your ${subscription?.plan.name ?? ''} plan allows ${max} active projects. Archive one or upgrade to add more.`,
              );
            }
          }
          const id = uuidv7();
          const row = await tx.project.create({
            data: {
              id,
              organizationId: ctx.organizationId,
              createdByMemberId: ctx.memberId,
              ...data(input),
            },
            select: projectSelect,
          });
          await writeAudit(tx, ctx, {
            action: 'project.created',
            entityType: 'project',
            entityId: id,
            entityLabel: row.name,
            after: auditFields(row),
          });
          return toProjectDto(row, emptyCounts(), 0);
        });
      } catch (err) {
        return codeTaken(err);
      }
    },

    async update(
      ctx: TenantContext,
      projectId: string,
      input: ProjectUpdateInput,
    ): Promise<ProjectDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const before = await loadVisibleProject(tx, ctx, projectId);
          assertProjectPermission(ctx, before.id, 'project.edit');
          assertNotArchived(before);
          const updated = await tx.project.updateMany({
            where: { id: before.id, organizationId: ctx.organizationId, version: input.version },
            data: { ...data(input), version: { increment: 1 } },
          });
          if (updated.count === 0) throw versionConflict();
          const after = await tx.project.findFirstOrThrow({
            where: { id: before.id },
            select: projectSelect,
          });
          const changes = diffFields(updateAuditFields(before), updateAuditFields(after));
          if (changes) {
            await writeAudit(tx, ctx, {
              action: 'project.updated',
              entityType: 'project',
              entityId: after.id,
              entityLabel: after.name,
              ...changes,
            });
          }
          const stats = await loadStats(tx, ctx.organizationId, [after.id]);
          return toProjectDto(after, stats.counts(after.id), stats.buildings(after.id));
        });
      } catch (err) {
        return codeTaken(err);
      }
    },

    /** Archive: hidden from lists, read-only, frees a plan slot. Refused while units are reserved. */
    async archive(ctx: TenantContext, projectId: string): Promise<void> {
      await withTenant(prisma, ctx, async (tx) => {
        const row = await loadVisibleProject(tx, ctx, projectId);
        assertProjectPermission(ctx, row.id, 'project.archive');
        assertNotArchived(row);
        const reserved = await tx.propertyUnit.count({
          where: {
            organizationId: ctx.organizationId,
            projectId: row.id,
            status: { in: [...BOOKING_CONTROLLED_STATUSES] },
          },
        });
        if (reserved > 0) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            `${reserved} unit(s) are on hold, booked or sold. A project with sales cannot be archived.`,
          );
        }
        await tx.project.update({
          where: { id: row.id },
          data: { archivedAt: new Date(), version: { increment: 1 } },
          select: { id: true },
        });
        await writeAudit(tx, ctx, {
          action: 'project.archived',
          entityType: 'project',
          entityId: row.id,
          entityLabel: row.name,
        });
      });
    },
  };
}

export function versionConflict(): AppError {
  return new AppError(
    ErrorCode.VERSION_CONFLICT,
    'Someone else changed this in the meantime. Reload to see the latest version.',
  );
}

export type ProjectsService = ReturnType<typeof createProjectsService>;
