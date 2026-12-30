import { ErrorCode, type PermissionKey } from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';
import { hasProjectPermission, projectsWith } from '../authz/project-access.js';

/**
 * Who may see and act on purchasing records.
 *
 * Purchase requests follow their project: a key held for the request's project (or
 * organization-wide) counts; a request without a project needs it organization-wide. The
 * requester always sees their own requests. Purchasers (quotations, orders) work across
 * the organization, so they see every request. Quotations, orders and goods receipts are
 * organization-level (`procurement.*` keys held organization-wide).
 */

/** Organization-wide keys that let someone see every request (they buy for all). */
const SEE_ALL_REQUESTS: PermissionKey[] = [
  'procurement.request.view',
  'procurement.quotation.manage',
  'procurement.po.view',
  'procurement.po.create',
];

type RequestScope = { projectId: string | null; requestedByMemberId: string };

export function holdsForRequest(
  ctx: TenantContext,
  projectId: string | null,
  key: PermissionKey,
): boolean {
  return projectId ? hasProjectPermission(ctx, projectId, key) : ctx.permissions.has(key);
}

export function canSeeRequest(ctx: TenantContext, request: RequestScope): boolean {
  return (
    request.requestedByMemberId === ctx.memberId ||
    SEE_ALL_REQUESTS.some((k) => ctx.permissions.has(k)) ||
    holdsForRequest(ctx, request.projectId, 'procurement.request.view')
  );
}

/** List filter matching `canSeeRequest`. */
export function requestVisibilityWhere(ctx: TenantContext): Prisma.PurchaseRequestWhereInput {
  if (SEE_ALL_REQUESTS.some((k) => ctx.permissions.has(k))) return {};
  const projects = projectsWith(ctx, 'procurement.request.view');
  const or: Prisma.PurchaseRequestWhereInput[] = [{ requestedByMemberId: ctx.memberId }];
  if (projects !== 'all' && projects.length > 0) or.push({ projectId: { in: projects } });
  return { OR: or };
}

export function assertSeesRequest(ctx: TenantContext, request: RequestScope): void {
  if (!canSeeRequest(ctx, request)) throw new NotFoundError('Purchase request not found.');
}

export const forbidden = (message = 'You do not have permission to do this.') =>
  new AppError(ErrorCode.FORBIDDEN, message);

export const invalidState = (message: string) => new AppError(ErrorCode.INVALID_STATE, message);
