import type { Prisma } from '../generated/prisma/client.js';
import { isUuid } from '../shared/ids.js';
import type { PrismaClient } from './prisma.js';

/**
 * Tenant-scoped database access (docs/TENANT_ISOLATION.md §4.1).
 *
 * Every query against tenant-owned tables runs inside one of these helpers. They
 * open a transaction and set the Row-Level Security context with
 * `set_config(..., true)` — i.e. SET LOCAL — so the context exists only for that
 * transaction and is gone at COMMIT/ROLLBACK, even on a pooled connection.
 *
 * Repositories accept only the branded transaction types below, so the compiler
 * rejects calling them with the bare Prisma client.
 */

declare const tenantBrand: unique symbol;
declare const userBrand: unique symbol;

/** Transaction with organization + user context: sees one organization's data. */
export type TenantTx = Prisma.TransactionClient & { readonly [tenantBrand]: true };

/** Transaction with only user context: sees the user's own memberships across orgs. */
export type UserTx = Prisma.TransactionClient & { readonly [userBrand]: true };

export interface TenantScope {
  organizationId: string;
  userId: string;
}

export interface TxOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  /** Max time the transaction may run (ms). Keep transactions short. */
  timeout?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_WAIT_MS = 5_000;

function assertUuid(value: string, label: string): void {
  // Context values reach SQL as bind parameters, but a malformed value must never
  // be silently accepted as "some context".
  if (!isUuid(value)) throw new Error(`Invalid ${label} for tenant context.`);
}

export async function withTenant<T>(
  prisma: PrismaClient,
  scope: TenantScope,
  fn: (tx: TenantTx) => Promise<T>,
  options: TxOptions = {},
): Promise<T> {
  assertUuid(scope.organizationId, 'organization id');
  assertUuid(scope.userId, 'user id');
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.org_id', ${scope.organizationId}, true),
                                set_config('app.user_id', ${scope.userId}, true)`;
      return fn(tx as TenantTx);
    },
    {
      timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
      maxWait: MAX_WAIT_MS,
      ...(options.isolationLevel ? { isolationLevel: options.isolationLevel } : {}),
    },
  );
}

export async function withUserContext<T>(
  prisma: PrismaClient,
  userId: string,
  fn: (tx: UserTx) => Promise<T>,
): Promise<T> {
  assertUuid(userId, 'user id');
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.user_id', ${userId}, true)`;
      return fn(tx as UserTx);
    },
    { timeout: DEFAULT_TIMEOUT_MS, maxWait: MAX_WAIT_MS },
  );
}

declare const invitationBrand: unique symbol;

/**
 * Transaction in which exactly one invitation is readable: the one whose token hash
 * was presented (RLS policy `invitation_by_token`). Possessing the emailed token is
 * the capability — no organization or user context is needed to read it.
 */
export type InvitationTx = Prisma.TransactionClient & { readonly [invitationBrand]: true };

const TOKEN_HASH = /^[0-9a-f]{64}$/;

export async function withInvitationToken<T>(
  prisma: PrismaClient,
  tokenHash: string,
  fn: (tx: InvitationTx) => Promise<T>,
): Promise<T> {
  if (!TOKEN_HASH.test(tokenHash)) throw new Error('Invalid invitation token hash.');
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.invitation_token_hash', ${tokenHash}, true)`;
      return fn(tx as InvitationTx);
    },
    { timeout: DEFAULT_TIMEOUT_MS, maxWait: MAX_WAIT_MS },
  );
}

/**
 * After an invitation has been found by its token, act inside that invitation's
 * organization (e.g. to show its name or create the membership). The organization id
 * comes from the database row the token unlocked — never from client input.
 */
export async function bindInvitationTenant(
  tx: InvitationTx,
  scope: { organizationId: string; userId?: string },
): Promise<TenantTx> {
  assertUuid(scope.organizationId, 'organization id');
  if (scope.userId) assertUuid(scope.userId, 'user id');
  await tx.$queryRaw`SELECT set_config('app.org_id', ${scope.organizationId}, true),
                            set_config('app.user_id', ${scope.userId ?? ''}, true)`;
  return tx as unknown as TenantTx;
}
