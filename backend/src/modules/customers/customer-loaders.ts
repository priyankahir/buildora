import { ErrorCode, type PermissionKey } from '@buildora/shared';
import type { TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';
import { findCustomer, lockCustomer, type CustomerRow } from './customers.repository.js';

/** Load a customer of the caller's organization, or 404 (also for other organizations' ids). */
export async function loadCustomer(
  tx: TenantTx,
  ctx: TenantContext,
  customerId: string,
): Promise<CustomerRow> {
  const row = await findCustomer(tx, ctx.organizationId, customerId);
  if (!row) throw new NotFoundError('Customer not found.');
  return row;
}

/** Same, holding the customer's row lock until the transaction ends (for any change). */
export async function loadCustomerForChange(
  tx: TenantTx,
  ctx: TenantContext,
  customerId: string,
): Promise<CustomerRow> {
  await lockCustomer(tx, ctx.organizationId, customerId);
  return loadCustomer(tx, ctx, customerId);
}

/** Archived customers stay readable but can no longer be changed (details or KYC). */
export function assertNotArchived(row: { archivedAt: Date | null }): void {
  if (row.archivedAt) {
    throw new AppError(ErrorCode.INVALID_STATE, 'This customer is archived and cannot be changed.');
  }
}

/**
 * Defence in depth for the most sensitive operations: the route already requires the
 * permission organization-wide; the service refuses too if it is ever wired differently.
 */
export function assertHolds(ctx: TenantContext, key: PermissionKey): void {
  if (!ctx.permissions.has(key)) {
    throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do this.');
  }
}

/** How a customer is named in audit records. */
export const customerLabel = (row: { customerCode: string; fullName: string }) =>
  `${row.customerCode} ${row.fullName}`;
