import {
  ErrorCode,
  type PaymentPlanDto,
  type PaymentPlanInput,
  type PaymentPlanListQuery,
  type PaymentPlanUpdateInput,
  type PermissionKey,
} from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { diffFields, writeAudit, type AuditFields } from '../audit/audit.writer.js';
import {
  assertProjectPermission,
  hasProjectPermission,
  projectsWith,
} from '../authz/project-access.js';
import { versionConflict } from '../projects/projects.service.js';

export const planSelect = {
  id: true,
  projectId: true,
  name: true,
  description: true,
  isActive: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  project: { select: { id: true, code: true, name: true } },
  milestones: {
    select: { id: true, label: true, percentage: true, trigger: true, daysAfter: true },
    orderBy: { sortOrder: 'asc' },
  },
  _count: { select: { bookings: true } },
} satisfies Prisma.PaymentPlanSelect;

type PlanRow = Prisma.PaymentPlanGetPayload<{ select: typeof planSelect }>;

/** "33.3300" → "33.33" (trailing zeros of NUMERIC(9,4) are noise on screen). */
export const percentText = (d: Prisma.Decimal) => d.toFixed(4).replace(/\.?0+$/, '');

export function toPlanDto(r: PlanRow): PaymentPlanDto {
  return {
    id: r.id,
    project: r.project,
    name: r.name,
    description: r.description,
    isActive: r.isActive,
    milestones: r.milestones.map((m) => ({
      id: m.id,
      label: m.label,
      percentage: percentText(m.percentage),
      trigger: m.trigger,
      daysAfter: m.daysAfter,
    })),
    bookingCount: r._count.bookings,
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function auditFields(r: PlanRow): AuditFields {
  return {
    name: r.name,
    project: r.project?.name ?? 'All projects',
    isActive: r.isActive,
    instalments: r.milestones.map(
      (m) =>
        `${m.label}: ${percentText(m.percentage)}%` +
        (m.trigger === 'DAYS_AFTER_BOOKING' ? ` (+${m.daysAfter ?? 0} days)` : '') +
        (m.trigger === 'ON_STAGE' ? ' (stage)' : ''),
    ),
  };
}

/**
 * Who may manage a plan: organization-wide `payment_plan.manage` for organization-wide
 * plans, or the permission in the plan's project.
 */
function assertCanManage(ctx: TenantContext, projectId: string | null): void {
  if (projectId) {
    assertProjectPermission(ctx, projectId, 'payment_plan.manage', 'Payment plan not found.');
  } else if (!ctx.permissions.has('payment_plan.manage')) {
    throw new AppError(
      ErrorCode.FORBIDDEN,
      'Only members who manage payment plans organization-wide can create plans for all projects.',
      { details: [{ field: 'projectId', message: 'Choose one of your projects' }] },
    );
  }
}

/** Reading plans: those who manage them, or who confirm bookings (they pick one). */
const READ_KEYS: PermissionKey[] = ['payment_plan.manage', 'booking.view', 'booking.confirm'];

function canReadPlan(ctx: TenantContext, projectId: string | null): boolean {
  return projectId === null
    ? READ_KEYS.some((k) => projectsWith(ctx, k) === 'all' || projectsWith(ctx, k).length > 0)
    : READ_KEYS.some((k) => hasProjectPermission(ctx, projectId, k));
}

async function assertProjectActive(tx: TenantTx, ctx: TenantContext, projectId: string) {
  const project = await tx.project.findFirst({
    where: { id: projectId, organizationId: ctx.organizationId },
    select: { id: true, archivedAt: true },
  });
  if (!project) throw new NotFoundError('Project not found.');
  if (project.archivedAt) {
    throw new AppError(
      ErrorCode.INVALID_STATE,
      'This project is archived. Choose an active project.',
    );
  }
}

function duplicateName(): AppError {
  return new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
    details: [{ field: 'name', message: 'A payment plan with this name already exists' }],
  });
}

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** The database's lower(name) index reports through a raw error, not P2002. */
const isNameIndexViolation = (err: unknown) =>
  isUniqueViolation(err) ||
  (err instanceof Error && err.message.includes('payment_plans_name_unique'));

function milestoneRows(ctx: TenantContext, planId: string, input: PaymentPlanInput) {
  return input.milestones.map((m, index) => ({
    id: uuidv7(),
    organizationId: ctx.organizationId,
    planId,
    sortOrder: index + 1,
    label: m.label,
    percentage: new Prisma.Decimal(m.percentage),
    trigger: m.trigger,
    daysAfter: m.trigger === 'DAYS_AFTER_BOOKING' ? (m.daysAfter ?? 0) : null,
  }));
}

async function readPlan(tx: TenantTx, id: string): Promise<PlanRow> {
  return tx.paymentPlan.findFirstOrThrow({ where: { id }, select: planSelect });
}

export function createPaymentPlansService(prisma: PrismaClient) {
  return {
    /**
     * Plans the member may see: organization-wide plans plus plans of projects where they
     * may manage plans or work with bookings. With `projectId`: the plans usable there.
     */
    async list(ctx: TenantContext, query: PaymentPlanListQuery): Promise<PaymentPlanDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        const scopes = READ_KEYS.map((k) => projectsWith(ctx, k));
        const visibleProjects = scopes.includes('all')
          ? null
          : [...new Set(scopes.flatMap((s) => (s === 'all' ? [] : s)))];
        const rows = await tx.paymentPlan.findMany({
          where: {
            organizationId: ctx.organizationId,
            ...(query.includeInactive ? {} : { isActive: true }),
            AND: [
              query.projectId ? { OR: [{ projectId: null }, { projectId: query.projectId }] } : {},
              visibleProjects === null
                ? {}
                : { OR: [{ projectId: null }, { projectId: { in: visibleProjects } }] },
            ],
          },
          select: planSelect,
          orderBy: [{ name: 'asc' }],
        });
        return rows.filter((r) => canReadPlan(ctx, r.projectId)).map(toPlanDto);
      });
    },

    async get(ctx: TenantContext, planId: string): Promise<PaymentPlanDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await tx.paymentPlan.findFirst({
          where: { id: planId, organizationId: ctx.organizationId },
          select: planSelect,
        });
        if (!row || !canReadPlan(ctx, row.projectId))
          throw new NotFoundError('Payment plan not found.');
        return toPlanDto(row);
      });
    },

    async create(ctx: TenantContext, input: PaymentPlanInput): Promise<PaymentPlanDto> {
      assertCanManage(ctx, input.projectId);
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          if (input.projectId) await assertProjectActive(tx, ctx, input.projectId);
          const id = uuidv7();
          await tx.paymentPlan.create({
            data: {
              id,
              organizationId: ctx.organizationId,
              projectId: input.projectId,
              name: input.name,
              description: input.description,
              isActive: input.isActive,
              createdByMemberId: ctx.memberId,
            },
            select: { id: true },
          });
          await tx.paymentPlanMilestone.createMany({ data: milestoneRows(ctx, id, input) });
          const row = await readPlan(tx, id);
          await writeAudit(tx, ctx, {
            action: 'payment_plan.created',
            entityType: 'payment_plan',
            entityId: id,
            entityLabel: row.name,
            after: auditFields(row),
          });
          return toPlanDto(row);
        });
      } catch (err) {
        if (isNameIndexViolation(err)) throw duplicateName();
        throw err;
      }
    },

    /**
     * Replace a plan's details and instalments (optimistic lock). Bookings keep their own
     * copy of the schedule, so editing a plan that was used never changes them.
     */
    async update(
      ctx: TenantContext,
      planId: string,
      input: PaymentPlanUpdateInput,
    ): Promise<PaymentPlanDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          await tx.$queryRaw`SELECT id FROM payment_plans
                             WHERE id = ${planId}::uuid AND organization_id = ${ctx.organizationId}::uuid
                             FOR UPDATE`;
          const before = await tx.paymentPlan.findFirst({
            where: { id: planId, organizationId: ctx.organizationId },
            select: planSelect,
          });
          if (!before || !canReadPlan(ctx, before.projectId)) {
            throw new NotFoundError('Payment plan not found.');
          }
          assertCanManage(ctx, before.projectId);
          if (input.projectId !== before.projectId) {
            assertCanManage(ctx, input.projectId);
            if (input.projectId) await assertProjectActive(tx, ctx, input.projectId);
          }
          const updated = await tx.paymentPlan.updateMany({
            where: { id: planId, organizationId: ctx.organizationId, version: input.version },
            data: {
              projectId: input.projectId,
              name: input.name,
              description: input.description,
              isActive: input.isActive,
              version: { increment: 1 },
            },
          });
          if (updated.count === 0) throw versionConflict();
          await tx.paymentPlanMilestone.deleteMany({
            where: { organizationId: ctx.organizationId, planId },
          });
          await tx.paymentPlanMilestone.createMany({ data: milestoneRows(ctx, planId, input) });
          const after = await readPlan(tx, planId);
          const changes = diffFields(auditFields(before), auditFields(after));
          if (changes) {
            await writeAudit(tx, ctx, {
              action: 'payment_plan.updated',
              entityType: 'payment_plan',
              entityId: planId,
              entityLabel: after.name,
              ...changes,
            });
          }
          return toPlanDto(after);
        });
      } catch (err) {
        if (isNameIndexViolation(err)) throw duplicateName();
        throw err;
      }
    },
  };
}

export type PaymentPlansService = ReturnType<typeof createPaymentPlansService>;
