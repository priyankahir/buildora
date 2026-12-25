import type { TenantTx } from '../../database/tenant.js';
import { cursorArgs, type CursorQuery } from '../../shared/pagination.js';

/** Current members (removed members are history, not listed). */
export async function listMembers(tx: TenantTx, organizationId: string, query: CursorQuery) {
  return tx.organizationMember.findMany({
    where: { organizationId, status: { not: 'REMOVED' } },
    select: {
      id: true,
      userId: true,
      status: true,
      joinedAt: true,
      user: { select: { fullName: true, email: true } },
      roles: {
        select: {
          projectId: true,
          project: { select: { name: true } },
          role: { select: { id: true, name: true } },
        },
      },
    },
    ...cursorArgs(query),
  });
}
