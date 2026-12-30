import {
  ErrorCode,
  type ApprovalRuleDto,
  type ApprovalRuleInput,
  type ApprovalRuleListQuery,
  type ApprovalRuleUpdateInput,
} from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { invalidField } from '../bookings/booking-common.js';
import { versionConflict } from '../projects/projects.service.js';
import { findRule, listRules, type RuleRow } from './approvals.repository.js';

const tierTaken = () =>
  new AppError(
    ErrorCode.CONFLICT,
    'Another active rule already covers this document type, project and amount.',
    {
      details: [
        {
          field: 'minAmount',
          message: 'Another active rule starts at this amount for the same scope',
        },
      ],
    },
  );
const isTierViolation = (err: unknown) =>
  err instanceof Error && err.message.includes('approval_rules_active_tier_key');

export function toRuleDto(row: RuleRow): ApprovalRuleDto {
  return {
    id: row.id,
    name: row.name,
    entityType: row.entityType,
    minAmount: row.minAmount.toFixed(2),
    project: row.project,
    steps: row.steps.map((s) => ({ stepNo: s.stepNo, role: s.role })),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

const audit = (r: {
  name: string;
  entityType: string;
  minAmount: string;
  projectId: string | null;
  steps: string[];
}) => ({
  name: r.name,
  entityType: r.entityType,
  minAmount: r.minAmount,
  projectId: r.projectId,
  steps: r.steps,
});

/** Roles must belong to this organization; the project must be active. Returns role names. */
async function checkRefs(tx: TenantTx, ctx: TenantContext, input: ApprovalRuleInput) {
  const roleIds = input.steps.map((s) => s.roleId);
  const roles = await tx.role.findMany({
    where: { organizationId: ctx.organizationId, id: { in: roleIds } },
    select: { id: true, name: true },
  });
  const names = new Map(roles.map((r) => [r.id, r.name]));
  roleIds.forEach((id, i) => {
    if (!names.has(id)) throw invalidField(`steps[${i}].roleId`, 'Choose a role');
  });
  if (input.projectId) {
    const project = await tx.project.findFirst({
      where: { id: input.projectId, organizationId: ctx.organizationId, archivedAt: null },
      select: { id: true },
    });
    if (!project) throw invalidField('projectId', 'Choose an active project');
  }
  return roleIds.map((id) => names.get(id) ?? id);
}

async function writeSteps(
  tx: TenantTx,
  ctx: TenantContext,
  ruleId: string,
  input: ApprovalRuleInput,
) {
  await tx.approvalRuleStep.createMany({
    data: input.steps.map((s, i) => ({
      id: uuidv7(),
      organizationId: ctx.organizationId,
      ruleId,
      stepNo: i + 1,
      roleId: s.roleId,
    })),
  });
}

async function load(tx: TenantTx, ctx: TenantContext, ruleId: string) {
  const row = await findRule(tx, ctx.organizationId, ruleId);
  if (!row) throw new NotFoundError('Approval rule not found.');
  return row;
}

/** Approval rules (organization settings). Requests already open keep their steps. */
export function createApprovalRulesService(prisma: PrismaClient) {
  return {
    async list(ctx: TenantContext, query: ApprovalRuleListQuery): Promise<ApprovalRuleDto[]> {
      return withTenant(prisma, ctx, async (tx) =>
        (await listRules(tx, ctx.organizationId, query)).map(toRuleDto),
      );
    },

    async create(ctx: TenantContext, input: ApprovalRuleInput): Promise<ApprovalRuleDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const roleNames = await checkRefs(tx, ctx, input);
          const id = uuidv7();
          await tx.approvalRule.create({
            data: {
              id,
              organizationId: ctx.organizationId,
              name: input.name,
              entityType: input.entityType,
              minAmount: new Prisma.Decimal(input.minAmount),
              projectId: input.projectId ?? null,
              createdByMemberId: ctx.memberId,
            },
            select: { id: true },
          });
          await writeSteps(tx, ctx, id, input);
          await writeAudit(tx, ctx, {
            action: 'approval_rule.created',
            entityType: 'approval_rule',
            entityId: id,
            entityLabel: input.name,
            after: audit({ ...input, projectId: input.projectId ?? null, steps: roleNames }),
          });
          return toRuleDto(await load(tx, ctx, id));
        });
      } catch (err) {
        if (isTierViolation(err)) throw tierTaken();
        throw err;
      }
    },

    async update(
      ctx: TenantContext,
      ruleId: string,
      input: ApprovalRuleUpdateInput,
    ): Promise<ApprovalRuleDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const before = await load(tx, ctx, ruleId);
          if (before.archivedAt) {
            throw new AppError(ErrorCode.INVALID_STATE, 'Archived rules cannot be changed.');
          }
          const roleNames = await checkRefs(tx, ctx, input);
          const updated = await tx.approvalRule.updateMany({
            where: { id: before.id, organizationId: ctx.organizationId, version: input.version },
            data: {
              name: input.name,
              entityType: input.entityType,
              minAmount: new Prisma.Decimal(input.minAmount),
              projectId: input.projectId ?? null,
              version: { increment: 1 },
            },
          });
          if (updated.count === 0) throw versionConflict();
          await tx.approvalRuleStep.deleteMany({
            where: { organizationId: ctx.organizationId, ruleId: before.id },
          });
          await writeSteps(tx, ctx, before.id, input);
          await writeAudit(tx, ctx, {
            action: 'approval_rule.updated',
            entityType: 'approval_rule',
            entityId: before.id,
            entityLabel: input.name,
            before: audit({
              name: before.name,
              entityType: before.entityType,
              minAmount: before.minAmount.toFixed(2),
              projectId: before.projectId,
              steps: before.steps.map((s) => s.role.name),
            }),
            after: audit({ ...input, projectId: input.projectId ?? null, steps: roleNames }),
          });
          return toRuleDto(await load(tx, ctx, before.id));
        });
      } catch (err) {
        if (isTierViolation(err)) throw tierTaken();
        throw err;
      }
    },

    async archive(ctx: TenantContext, ruleId: string): Promise<void> {
      await withTenant(prisma, ctx, async (tx) => {
        const row = await load(tx, ctx, ruleId);
        if (row.archivedAt)
          throw new AppError(ErrorCode.INVALID_STATE, 'This rule is already archived.');
        await tx.approvalRule.updateMany({
          where: { id: row.id, organizationId: ctx.organizationId },
          data: { archivedAt: new Date(), version: { increment: 1 } },
        });
        await writeAudit(tx, ctx, {
          action: 'approval_rule.archived',
          entityType: 'approval_rule',
          entityId: row.id,
          entityLabel: row.name,
        });
      });
    },
  };
}

export type ApprovalRulesService = ReturnType<typeof createApprovalRulesService>;
