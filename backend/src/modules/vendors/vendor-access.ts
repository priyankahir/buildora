import { ErrorCode, type PermissionKey, type VendorKind } from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';
import { findVendor, lockVendor, type VendorRow } from './vendors.repository.js';

/**
 * Who may see and change which vendors. One list holds suppliers and contractors:
 * `vendor.*` covers suppliers, `contractor.*` covers contractors (organization-wide; vendors
 * do not belong to a project).
 *
 * - See: holding the view permission of at least ONE of the vendor's kinds.
 * - Change: holding the manage permission of EVERY kind the vendor has (before and after
 *   the change), so a contractor manager cannot edit a supplier by ticking "contractor".
 * Invisible vendors answer 404 (they do not exist for the caller), visible but not
 * allowed 403.
 */

const VIEW_KEY: Record<VendorKind, PermissionKey> = {
  SUPPLIER: 'vendor.view',
  CONTRACTOR: 'contractor.view',
};
const MANAGE_KEY: Record<VendorKind, PermissionKey> = {
  SUPPLIER: 'vendor.manage',
  CONTRACTOR: 'contractor.manage',
};

interface Kinds {
  isSupplier: boolean;
  isContractor: boolean;
}

const kindsOf = (v: Kinds): VendorKind[] => [
  ...(v.isSupplier ? (['SUPPLIER'] as const) : []),
  ...(v.isContractor ? (['CONTRACTOR'] as const) : []),
];

const forbidden = () => new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do this.');

export function canViewVendor(ctx: TenantContext, vendor: Kinds): boolean {
  return kindsOf(vendor).some((kind) => ctx.permissions.has(VIEW_KEY[kind]));
}

export function canManageVendor(ctx: TenantContext, ...states: Kinds[]): boolean {
  const kinds = new Set(states.flatMap(kindsOf));
  return kinds.size > 0 && [...kinds].every((kind) => ctx.permissions.has(MANAGE_KEY[kind]));
}

export function assertCanManageVendor(ctx: TenantContext, ...states: Kinds[]): void {
  if (!canManageVendor(ctx, ...states)) throw forbidden();
}

/** List filter: the kinds the caller may see (never empty: the route guard requires one). */
export function vendorVisibilityWhere(ctx: TenantContext): Prisma.VendorWhereInput {
  const suppliers = ctx.permissions.has('vendor.view');
  const contractors = ctx.permissions.has('contractor.view');
  if (suppliers && contractors) return {};
  if (suppliers) return { isSupplier: true };
  if (contractors) return { isContractor: true };
  return { id: { in: [] } };
}

/** A vendor the caller may see, or 404 (also for other organizations' ids). */
export async function loadVendor(
  tx: TenantTx,
  ctx: TenantContext,
  vendorId: string,
): Promise<VendorRow> {
  const row = await findVendor(tx, ctx.organizationId, vendorId);
  if (!row || !canViewVendor(ctx, row)) throw new NotFoundError('Vendor not found.');
  return row;
}

/** Same, holding the vendor's row lock until the transaction ends (for any change). */
export async function loadVendorForChange(
  tx: TenantTx,
  ctx: TenantContext,
  vendorId: string,
): Promise<VendorRow> {
  await lockVendor(tx, ctx.organizationId, vendorId);
  return loadVendor(tx, ctx, vendorId);
}

/** Archived vendors stay readable but can no longer be changed. */
export function assertVendorNotArchived(row: { archivedAt: Date | null }): void {
  if (row.archivedAt) {
    throw new AppError(ErrorCode.INVALID_STATE, 'This vendor is archived and cannot be changed.');
  }
}

/** Defence in depth: the route already requires the permission organization-wide. */
export function assertHolds(ctx: TenantContext, key: PermissionKey): void {
  if (!ctx.permissions.has(key)) throw forbidden();
}

/** How a vendor is named in audit records. */
export const vendorLabel = (row: { vendorCode: string; name: string }) =>
  `${row.vendorCode} ${row.name}`;
