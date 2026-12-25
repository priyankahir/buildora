import type { TenantTx } from '../../database/tenant.js';
import { cursorArgs, type CursorQuery } from '../../shared/pagination.js';

export async function listMembers(tx: TenantTx, organizationId: string, query: CursorQuery) {
  return tx.organizationMember.findMany({
    where: { organizationId },
    select: {
      id: true,
      userId: true,
      status: true,
      joinedAt: true,
      user: { select: { fullName: true, email: true } },
      roles: { select: { role: { select: { name: true } } } },
    },
    ...cursorArgs(query),
  });
}
