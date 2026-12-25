import type { PrismaClient } from './prisma.js';

export interface DatabaseRoleInfo {
  roleName: string;
  isSuperuser: boolean;
  bypassesRls: boolean;
}

/** Minimal database surface needed for health checks and boot-time safety checks. */
export interface DatabaseProbe {
  ping(): Promise<void>;
  getRoleInfo(): Promise<DatabaseRoleInfo>;
}

export function createDatabaseProbe(prisma: PrismaClient): DatabaseProbe {
  return {
    async ping() {
      await prisma.$queryRaw`SELECT 1`;
    },
    async getRoleInfo() {
      const rows = await prisma.$queryRaw<
        { rolname: string; rolsuper: boolean; rolbypassrls: boolean }[]
      >`
        SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
      const row = rows[0];
      if (!row) throw new Error('Could not read the current database role.');
      return { roleName: row.rolname, isSuperuser: row.rolsuper, bypassesRls: row.rolbypassrls };
    },
  };
}

export class UnsafeDatabaseRoleError extends Error {
  constructor(role: DatabaseRoleInfo) {
    super(
      `Refusing to start: database role "${role.roleName}" has ` +
        [role.isSuperuser && 'SUPERUSER', role.bypassesRls && 'BYPASSRLS']
          .filter(Boolean)
          .join(' and ') +
        '. The API must connect as the least-privileged application role (buildora_app). ' +
        'See docs/TENANT_ISOLATION.md §4.2.',
    );
    this.name = 'UnsafeDatabaseRoleError';
  }
}

/**
 * Row-Level Security does not apply to superusers or BYPASSRLS roles, so connecting
 * with one would silently disable tenant isolation. The API refuses to start.
 */
export async function assertSafeDatabaseRole(probe: DatabaseProbe): Promise<DatabaseRoleInfo> {
  const role = await probe.getRoleInfo();
  if (role.isSuperuser || role.bypassesRls) throw new UnsafeDatabaseRoleError(role);
  return role;
}
