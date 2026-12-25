import type { PermissionKey } from '@buildora/shared';

export interface ResolvedGrants {
  roles: readonly string[];
  /** Organization-wide permissions. */
  permissions: ReadonlySet<PermissionKey>;
  /** Extra permissions per project (project-scoped roles). */
  projectPermissions: ReadonlyMap<string, ReadonlySet<PermissionKey>>;
}

/**
 * In-process cache of a member's permissions, keyed by (memberId, authzVersion).
 *
 * Correctness does not depend on expiry: the version is read from the database on
 * every request, and database triggers bump it whenever roles, role permissions or
 * the member's status change. A stale entry is therefore never *used* — it simply
 * stops being looked up and is evicted by size. Safe across multiple API instances.
 * (A shared Redis cache can replace this later without changing callers.)
 */
export class PermissionCache {
  private readonly entries = new Map<string, ResolvedGrants>();

  constructor(private readonly maxEntries = 10_000) {}

  private static key(memberId: string, version: number): string {
    return `${memberId}:${version}`;
  }

  get(memberId: string, version: number): ResolvedGrants | undefined {
    const key = PermissionCache.key(memberId, version);
    const hit = this.entries.get(key);
    if (hit) {
      // Refresh recency (Map preserves insertion order → oldest first).
      this.entries.delete(key);
      this.entries.set(key, hit);
    }
    return hit;
  }

  set(memberId: string, version: number, grants: ResolvedGrants): void {
    const key = PermissionCache.key(memberId, version);
    this.entries.delete(key);
    this.entries.set(key, grants);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}
