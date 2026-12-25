import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getSystemRoleTemplate, type AuditLogDto, type RoleDto } from '@buildora/shared';
import { withTenant } from '../../../database/tenant.js';
import { uuidv7 } from '../../../shared/ids.js';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
  ownerPrisma,
  testPrisma,
} from '../../../test/db.js';
import {
  hasTestDatabase,
  TEST_MFA_HEADER,
  TEST_USER_HEADER,
  withCsrf,
} from '../../../test/helpers.js';

/** Role editor, escalation guards (SEC-PE), audit log (SEC-AUD) and org MFA requirement. */
describe.skipIf(!hasTestDatabase)('role editor, audit log & security settings', () => {
  const app = buildDbTestApp();
  let orgId = '';
  let otherOrgId = '';
  const ids = { owner: '', admin: '', readOnly: '', sales: '', otherOwner: '' };

  const as = (userId: string, org = orgId) => ({
    get: (path: string) =>
      request(app)
        .get(`/api/v1/organization${path}`)
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org),
    send: (method: 'post' | 'put' | 'patch' | 'delete', path: string, body: object = {}) =>
      withCsrf(request(app)[method](`/api/v1/organization${path}`))
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org)
        .send(body),
  });

  async function roles(userId = ids.owner): Promise<RoleDto[]> {
    const res = await as(userId).get('/roles');
    expect(res.status).toBe(200);
    return res.body.data as RoleDto[];
  }
  const roleByKey = async (key: string) => (await roles()).find((r) => r.systemKey === key)!;

  async function auditLog(userId = ids.owner, query = ''): Promise<AuditLogDto[]> {
    const res = await as(userId).get(`/audit-logs${query}`);
    expect(res.status).toBe(200);
    return res.body.data as AuditLogDto[];
  }

  beforeAll(async () => {
    const owner = await createUser('Olivia Owner');
    const admin = await createUser('Adam Admin');
    const readOnly = await createUser('Riya Reader');
    const sales = await createUser('Sam Sales');
    const otherOwner = await createUser('Other Owner');
    orgId = (await createOrganization(owner.id, 'Audit Builders')).id;
    otherOrgId = (await createOrganization(otherOwner.id, 'Other Builders')).id;
    await addMember(orgId, owner.id, admin.id, ['ADMIN']);
    await addMember(orgId, owner.id, readOnly.id, ['READ_ONLY']);
    await addMember(orgId, owner.id, sales.id, ['SALES_EXECUTIVE']);
    Object.assign(ids, {
      owner: owner.id,
      admin: admin.id,
      readOnly: readOnly.id,
      sales: sales.id,
      otherOwner: otherOwner.id,
    });
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('custom roles', () => {
    it('creates a custom role and records it in the audit log', async () => {
      const res = await as(ids.admin).send('post', '/roles', {
        name: 'Site Supervisor',
        description: 'Daily site reports',
        permissions: ['construction.view', 'construction.dsr.create', 'construction.view'],
      });
      expect(res.status).toBe(201);
      const role = res.body.data as RoleDto;
      expect(role).toMatchObject({
        name: 'Site Supervisor',
        isSystem: false,
        permissions: ['construction.dsr.create', 'construction.view'],
        memberCount: 0,
      });
      const [entry] = await auditLog(ids.owner, '?action=role.created');
      expect(entry).toMatchObject({
        action: 'role.created',
        entityId: role.id,
        entityLabel: 'Site Supervisor',
        actor: { name: 'Adam Admin' },
      });
    });

    it('rejects duplicate names (409) and unknown permissions (422)', async () => {
      const dup = await as(ids.owner).send('post', '/roles', {
        name: 'Site Supervisor',
        permissions: [],
      });
      expect(dup.status).toBe(409);
      const bad = await as(ids.owner).send('post', '/roles', {
        name: 'Hacker',
        permissions: ['platform.superpowers'],
      });
      expect(bad.status).toBe(422);
    });

    it('PE-03: nobody can put a permission they lack into a role', async () => {
      // Admins lack org.billing.manage.
      const res = await as(ids.admin).send('post', '/roles', {
        name: 'Billing Helper',
        permissions: ['org.billing.manage'],
      });
      expect(res.status).toBe(403);
      const custom = (await roles()).find((r) => r.name === 'Site Supervisor')!;
      const edit = await as(ids.admin).send('put', `/roles/${custom.id}`, {
        name: 'Site Supervisor',
        permissions: [...custom.permissions, 'org.billing.manage'],
      });
      expect(edit.status).toBe(403);
    });

    it('needs org.role.manage: Read Only gets 403', async () => {
      const res = await as(ids.readOnly).send('post', '/roles', { name: 'Nope', permissions: [] });
      expect(res.status).toBe(403);
    });

    it('the Owner role cannot be edited; built-in roles keep their name', async () => {
      const owner = await roleByKey('ORG_OWNER');
      const res = await as(ids.owner).send('put', `/roles/${owner.id}`, {
        name: owner.name,
        description: owner.description,
        permissions: [],
      });
      expect(res.status).toBe(403);

      const sales = await roleByKey('SALES_EXECUTIVE');
      const rename = await as(ids.owner).send('put', `/roles/${sales.id}`, {
        name: 'Renamed',
        description: sales.description,
        permissions: sales.permissions,
      });
      expect(rename.status).toBe(422);
    });

    it('editing a built-in role applies to its members on the very next request', async () => {
      const sales = await roleByKey('SALES_EXECUTIVE');
      // Sales Executives cannot see members by default.
      expect((await as(ids.sales).get('/members')).status).toBe(403);
      const res = await as(ids.owner).send('put', `/roles/${sales.id}`, {
        name: sales.name,
        description: sales.description,
        permissions: [...sales.permissions, 'org.member.view'],
      });
      expect(res.status).toBe(200);
      expect((await as(ids.sales).get('/members')).status).toBe(200);

      const [entry] = await auditLog(ids.owner, '?action=role.updated');
      expect(entry?.after).toEqual({ permissionsAdded: ['org.member.view'] });

      // Restore the template.
      await as(ids.owner).send('put', `/roles/${sales.id}`, {
        name: sales.name,
        description: sales.description,
        permissions: [...getSystemRoleTemplate('SALES_EXECUTIVE').permissions],
      });
      expect((await as(ids.sales).get('/members')).status).toBe(403);
    });

    it('a non-owner cannot edit a role they hold themselves', async () => {
      const admin = await roleByKey('ADMIN');
      const res = await as(ids.admin).send('put', `/roles/${admin.id}`, {
        name: admin.name,
        description: admin.description,
        permissions: admin.permissions.filter((p) => p !== 'crm.lead.delete'),
      });
      expect(res.status).toBe(403);
    });

    it('roles in use and built-in roles cannot be deleted; unused custom roles can', async () => {
      const builtIn = await roleByKey('EMPLOYEE');
      expect((await as(ids.owner).send('delete', `/roles/${builtIn.id}`)).status).toBe(403);

      const created = await as(ids.owner).send('post', '/roles', {
        name: 'Temporary',
        permissions: ['document.view'],
      });
      const temp = created.body.data as RoleDto;
      const member = (await as(ids.owner).get('/members')).body.data.find(
        (m: { fullName: string }) => m.fullName === 'Riya Reader',
      ) as { id: string; roleIds: string[] };
      await as(ids.owner).send('put', `/members/${member.id}/roles`, {
        roleIds: [...member.roleIds, temp.id],
      });
      expect((await as(ids.owner).send('delete', `/roles/${temp.id}`)).status).toBe(409);

      await as(ids.owner).send('put', `/members/${member.id}/roles`, { roleIds: member.roleIds });
      expect((await as(ids.owner).send('delete', `/roles/${temp.id}`)).status).toBe(204);
      expect((await roles()).some((r) => r.id === temp.id)).toBe(false);
      const [entry] = await auditLog(ids.owner, '?action=role.deleted');
      expect(entry?.entityLabel).toBe('Temporary');
    });

    it('IDOR: another organization’s role id is 404', async () => {
      const foreign = (await as(ids.otherOwner, otherOrgId).get('/roles')).body.data[1] as RoleDto;
      const res = await as(ids.owner).send('put', `/roles/${foreign.id}`, {
        name: foreign.name,
        description: foreign.description,
        permissions: [],
      });
      expect(res.status).toBe(404);
    });
  });

  describe('audit log', () => {
    it('records member changes with before/after values', async () => {
      const member = (await as(ids.owner).get('/members')).body.data.find(
        (m: { fullName: string }) => m.fullName === 'Sam Sales',
      ) as { id: string };
      await as(ids.owner).send('patch', `/members/${member.id}`, { status: 'SUSPENDED' });
      await as(ids.owner).send('patch', `/members/${member.id}`, { status: 'ACTIVE' });
      const entries = await auditLog(ids.owner, '?entityType=member');
      const suspended = entries.find(
        (e) => e.action === 'member.status_changed' && e.after?.['status'] === 'SUSPENDED',
      );
      expect(suspended).toMatchObject({
        entityId: member.id,
        entityLabel: 'Sam Sales',
        before: { status: 'ACTIVE' },
        actor: { name: 'Olivia Owner' },
      });
    });

    it('starts with the organization being created', async () => {
      const entries = await auditLog(ids.owner, '?action=organization.created');
      expect(entries).toHaveLength(1);
    });

    it('is newest first and paginates with a cursor', async () => {
      const first = await as(ids.owner).get('/audit-logs?pageSize=2');
      expect(first.body.meta.hasMore).toBe(true);
      const page1 = first.body.data as AuditLogDto[];
      expect(page1[0]!.createdAt >= page1[1]!.createdAt).toBe(true);
      const second = await as(ids.owner).get(
        `/audit-logs?pageSize=2&cursor=${first.body.meta.nextCursor as string}`,
      );
      const page2 = second.body.data as AuditLogDto[];
      expect(page2.some((e) => page1.some((p) => p.id === e.id))).toBe(false);
    });

    it('needs org.audit.view (Read Only gets 403)', async () => {
      expect((await as(ids.readOnly).get('/audit-logs')).status).toBe(403);
    });

    it('is isolated per organization', async () => {
      const mine = await auditLog(ids.owner);
      const other = await as(ids.otherOwner, otherOrgId).get('/audit-logs');
      const otherIds = new Set((other.body.data as AuditLogDto[]).map((e) => e.id));
      expect(mine.some((e) => otherIds.has(e.id))).toBe(false);
    });

    it('is append-only: the app role cannot change it and even the owner role cannot delete', async () => {
      const [entry] = await auditLog();
      await expect(
        withTenant(testPrisma(), { organizationId: orgId, userId: ids.owner }, (tx) =>
          tx.auditLog.update({ where: { id: entry!.id }, data: { action: 'role.deleted' } }),
        ),
      ).rejects.toThrow();
      // The owner role (table owner, used for migrations) with the org context set, so
      // RLS shows the row: the trigger still refuses.
      await expect(
        ownerPrisma().$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.org_id', ${orgId}, true)`;
          return tx.$executeRaw`DELETE FROM audit_logs WHERE id = ${entry!.id}::uuid`;
        }),
      ).rejects.toThrow(/append-only/);
      expect((await auditLog()).some((e) => e.id === entry!.id)).toBe(true);
    });

    it('validates filters', async () => {
      expect((await as(ids.owner).get('/audit-logs?action=drop.tables')).status).toBe(422);
      expect((await as(ids.owner).get(`/audit-logs?actorMemberId=${uuidv7()}`)).status).toBe(200);
    });
  });

  describe('require two-factor for the organization', () => {
    it('cannot be turned on by someone without two-factor themselves', async () => {
      const res = await as(ids.owner).send('put', '/security', { requireMfa: true });
      expect(res.status).toBe(422);
    });

    it('blocks members without two-factor (403 MFA_REQUIRED), lets others in', async () => {
      const on = await as(ids.owner)
        .send('put', '/security', { requireMfa: true })
        .set(TEST_MFA_HEADER, 'yes');
      expect(on.status).toBe(200);
      expect(on.body.data.requireMfa).toBe(true);

      const blocked = await as(ids.admin).get('/members');
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('MFA_REQUIRED');
      expect((await as(ids.admin).get('/members').set(TEST_MFA_HEADER, 'yes')).status).toBe(200);

      const log = await as(ids.owner)
        .get('/audit-logs?action=organization.security_updated')
        .set(TEST_MFA_HEADER, 'yes');
      expect(log.body.data[0]).toMatchObject({
        before: { requireMfa: false },
        after: { requireMfa: true },
      });

      const off = await as(ids.owner)
        .send('put', '/security', { requireMfa: false })
        .set(TEST_MFA_HEADER, 'yes');
      expect(off.status).toBe(200);
      expect((await as(ids.admin).get('/members')).status).toBe(200);
    });

    it('PERMISSION_DENIED is written to the security log', async () => {
      await as(ids.readOnly).get('/audit-logs');
      // Recorded without delaying the response: poll briefly.
      let events: { metadata: unknown }[] = [];
      for (let i = 0; i < 20 && events.length === 0; i += 1) {
        events = await ownerPrisma().securityEvent.findMany({
          where: { organizationId: orgId, userId: ids.readOnly, type: 'PERMISSION_DENIED' },
          select: { metadata: true },
        });
        if (events.length === 0) await new Promise((r) => setTimeout(r, 100));
      }
      expect(events.length).toBeGreaterThan(0);
      expect(events.some((e) => JSON.stringify(e.metadata).includes('org.audit.view'))).toBe(true);
    });
  });
});
