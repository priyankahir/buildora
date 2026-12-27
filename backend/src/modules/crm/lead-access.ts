import { ErrorCode, type PermissionKey } from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';
import { hasProjectPermission, projectsWith } from '../authz/project-access.js';

/**
 * Who may see and change which lead (docs/SECURITY.md §3, docs/BUSINESS_WORKFLOWS.md §1).
 *
 * CRM permissions can be granted organization-wide or for one project (a salesperson
 * who sells only "Skyline"). A lead's project is its `projectId` (nullable):
 *
 * - `crm.lead.view_all` — every lead in the projects where it is held; organization-wide
 *   it also covers leads without a project.
 * - `crm.lead.view_own` — leads ASSIGNED TO or CREATED BY the member, in the projects
 *   where it is held; organization-wide it covers all of the member's own leads.
 *
 * Action permissions (`crm.lead.edit`, `crm.lead.assign`, `crm.lead.delete`,
 * `crm.site_visit.manage`) are checked against the lead's project the same way, AFTER
 * visibility: someone who cannot see a lead gets 404, someone who can see it but may
 * not act gets 403. Always pass the lead row read from the database, never client input.
 */

type Ctx = Pick<TenantContext, 'memberId' | 'permissions' | 'projectPermissions'>;
export type LeadAccessRow = {
  projectId: string | null;
  assignedMemberId: string | null;
  createdByMemberId: string;
};

/** Prisma `where` fragment restricting leads to those the member may see. */
export function leadVisibilityWhere(ctx: Ctx): Prisma.LeadWhereInput {
  const all = projectsWith(ctx, 'crm.lead.view_all');
  if (all === 'all') return {};
  const own = projectsWith(ctx, 'crm.lead.view_own');
  const mine: Prisma.LeadWhereInput = {
    OR: [{ assignedMemberId: ctx.memberId }, { createdByMemberId: ctx.memberId }],
  };
  const branches: Prisma.LeadWhereInput[] = [];
  if (all.length > 0) branches.push({ projectId: { in: all } });
  if (own === 'all') branches.push(mine);
  else if (own.length > 0) branches.push({ AND: [mine, { projectId: { in: own } }] });
  // No branch → the member sees nothing (an impossible condition, not "everything").
  return branches.length > 0 ? { OR: branches } : { id: { in: [] } };
}

/** The member holds `key` for this lead's project (organization-wide for project-less leads). */
export function hasLeadPermission(ctx: Ctx, lead: LeadAccessRow, key: PermissionKey): boolean {
  return lead.projectId === null
    ? ctx.permissions.has(key)
    : hasProjectPermission(ctx, lead.projectId, key);
}

export function canViewLead(ctx: Ctx, lead: LeadAccessRow): boolean {
  if (hasLeadPermission(ctx, lead, 'crm.lead.view_all')) return true;
  const isMine = lead.assignedMemberId === ctx.memberId || lead.createdByMemberId === ctx.memberId;
  if (!isMine) return false;
  // Own leads: view_own held for the lead's project, or organization-wide.
  return (
    ctx.permissions.has('crm.lead.view_own') || hasLeadPermission(ctx, lead, 'crm.lead.view_own')
  );
}

/** 404 unless the member can see the lead. */
export function assertCanViewLead(
  ctx: Ctx,
  lead: LeadAccessRow | null,
): asserts lead is LeadAccessRow {
  if (!lead || !canViewLead(ctx, lead)) throw new NotFoundError('Lead not found.');
}

/** 404 when the lead is invisible, 403 when visible but `key` is not held for it. */
export function assertLeadPermission(
  ctx: Ctx,
  lead: LeadAccessRow | null,
  key: PermissionKey,
): void {
  assertCanViewLead(ctx, lead);
  if (!hasLeadPermission(ctx, lead, key)) {
    throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do this.');
  }
}

/**
 * Moving a lead to another project (or creating it in one) needs the action permission
 * in the TARGET project too — otherwise a project-scoped salesperson could push leads
 * into projects they cannot work in, or pull them out of view of the right team.
 */
export function assertLeadPermissionInProject(
  ctx: Ctx,
  projectId: string | null,
  key: PermissionKey,
): void {
  const ok =
    projectId === null ? ctx.permissions.has(key) : hasProjectPermission(ctx, projectId, key);
  if (!ok) {
    throw new AppError(
      ErrorCode.FORBIDDEN,
      projectId === null
        ? 'Only members with organization-wide CRM access can keep leads without a project.'
        : 'You do not have CRM access to this project.',
      { details: [{ field: 'projectId', message: 'Not allowed for this project' }] },
    );
  }
}
