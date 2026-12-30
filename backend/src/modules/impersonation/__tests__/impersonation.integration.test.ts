import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ImpersonationDto, OrganizationContextDto } from '@buildora/shared';
import { createDatabaseProbe } from '../../../database/database-probe.js';
import { withTenant } from '../../../database/tenant.js';
import {
  addMember,
  createOrganization,
  createUser,
  disconnectTestClients,
  testPrisma,
} from '../../../test/db.js';
import {
  buildTestApp,
  hasTestDatabase,
  TEST_MFA_HEADER,
  TEST_USER_HEADER,
  withCsrf,
} from '../../../test/helpers.js';
import { memoryTransport } from '../../email/email.service.js';
import { data, errorCode } from '../../crm/__tests__/crm-world.js';

describe.skipIf(!hasTestDatabase)('Owner "View as member" (read-only impersonation)', () => {
  const prisma = testPrisma();
  const mail = memoryTransport();
  const app = buildTestApp({ prisma, database: createDatabaseProbe(prisma), emailTransport: mail });

  let orgId: string;
  let otherOrgId: string;
  let owner: { id: string; email: string };
  let ownerMemberId: string;
  let sales: { id: string; email: string };
  let salesMemberId: string;
  let admin: { id: string };
  let coOwnerMemberId: string;
  let suspendedMemberId: string;
  let outsiderMemberId: string;

  const as = (user: string, mfa = true) => ({
    get: (path: string, org = orgId) =>
      request(app)
        .get(`/api/v1/organization${path}`)
        .set(TEST_USER_HEADER, user)
        .set(TEST_MFA_HEADER, mfa ? 'yes' : 'no')
        .set('X-Organization-Id', org),
    send: (method: 'post' | 'put' | 'patch' | 'delete', path: string, body?: object, org = orgId) =>
      withCsrf(request(app)[method](`/api/v1/organization${path}`))
        .set(TEST_USER_HEADER, user)
        .set(TEST_MFA_HEADER, mfa ? 'yes' : 'no')
        .set('X-Organization-Id', org)
        .send(body),
    context: async (org = orgId) =>
      data<OrganizationContextDto>(
        await request(app)
          .get(`/api/v1/me/organizations/${org}/context`)
          .set(TEST_USER_HEADER, user)
          .set(TEST_MFA_HEADER, mfa ? 'yes' : 'no'),
      ),
  });

  const memberIdOf = (organizationId: string, userId: string) =>
    withTenant(prisma, { organizationId, userId }, async (tx) => {
      const m = await tx.organizationMember.findFirstOrThrow({
        where: { organizationId, userId },
        select: { id: true },
      });
      return m.id;
    });

  const sessions = () =>
    withTenant(prisma, { organizationId: orgId, userId: owner.id }, (tx) =>
      tx.impersonationSession.findMany({ orderBy: { startedAt: 'asc' } }),
    );
  const auditActions = () =>
    withTenant(prisma, { organizationId: orgId, userId: owner.id }, (tx) =>
      tx.auditLog.findMany({
        where: { action: { startsWith: 'member.impersonation' } },
        orderBy: { createdAt: 'asc' },
        select: { action: true, actorType: true, actorMemberId: true, entityId: true, after: true },
      }),
    );
  const stopAll = () => as(owner.id).send('delete', '/impersonation');

  beforeAll(async () => {
    owner = await createUser('Olivia Owner');
    orgId = (await createOrganization(owner.id, 'Gamma Homes')).id;
    ownerMemberId = await memberIdOf(orgId, owner.id);
    sales = await createUser('Sam Sales');
    salesMemberId = await addMember(orgId, owner.id, sales.id, ['SALES_EXECUTIVE']);
    admin = await createUser('Ada Admin');
    await addMember(orgId, owner.id, admin.id, ['ADMIN']);
    coOwnerMemberId = await addMember(orgId, owner.id, (await createUser('Co Owner')).id, [
      'ORG_OWNER',
    ]);
    suspendedMemberId = await addMember(
      orgId,
      owner.id,
      (await createUser('Sid Suspended')).id,
      ['SALES_EXECUTIVE'],
      'SUSPENDED',
    );
    const otherOwner = await createUser('Other Owner');
    otherOrgId = (await createOrganization(otherOwner.id, 'Delta Estates')).id;
    outsiderMemberId = await addMember(otherOrgId, otherOwner.id, (await createUser('Out')).id, [
      'SALES_EXECUTIVE',
    ]);
  }, 120_000);

  beforeEach(async () => {
    await stopAll();
    mail.clear();
  });

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('starts a 30-minute read-only session, emails the member and audits it', async () => {
    const res = await as(owner.id).send('post', '/impersonation', { memberId: salesMemberId });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const dto = data<ImpersonationDto>(res);
    expect(dto).toMatchObject({
      actorMemberId: ownerMemberId,
      actorName: 'Olivia Owner',
      targetMemberId: salesMemberId,
      targetName: 'Sam Sales',
    });
    const minutes = (Date.parse(dto.expiresAt) - Date.parse(dto.startedAt)) / 60_000;
    expect(minutes).toBe(30);

    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({
      to: sales.email,
      subject: 'Olivia Owner is viewing Buildora as you',
    });
    const audit = await auditActions();
    expect(audit.at(-1)).toMatchObject({
      action: 'member.impersonation_started',
      actorType: 'MEMBER',
      actorMemberId: ownerMemberId,
      entityId: salesMemberId,
    });
  });

  it('shows the workspace with the member’s permissions, and refuses every change', async () => {
    await as(owner.id).send('post', '/impersonation', { memberId: salesMemberId }).expect(201);

    const ctx = await as(owner.id).context();
    expect(ctx.memberId).toBe(salesMemberId);
    expect(ctx.roles).toEqual(['Sales Executive']);
    expect(ctx.permissions).not.toContain('org.member.manage');
    expect(ctx.impersonation).toMatchObject({ targetMemberId: salesMemberId });

    // Reads follow the member's permissions: a sales executive cannot see the audit log.
    expect(errorCode(await as(owner.id).get('/audit-logs'))).toBe('FORBIDDEN');
    expect((await as(owner.id).get('/crm/leads')).status).toBe(200);

    // Writes are refused whatever the member could do.
    for (const [method, path, body] of [
      ['post', '/crm/leads', { fullName: 'X', phone: '9000000000' }],
      ['patch', `/members/${salesMemberId}`, { status: 'SUSPENDED' }],
      ['post', '/impersonation', { memberId: salesMemberId }],
    ] as const) {
      const res = await as(owner.id).send(method, path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(errorCode(res)).toBe('IMPERSONATION_READ_ONLY');
    }
  });

  it('stops: the owner gets their own workspace back and the stop is audited as theirs', async () => {
    await as(owner.id).send('post', '/impersonation', { memberId: salesMemberId }).expect(201);
    await as(owner.id).send('delete', '/impersonation').expect(204);

    const ctx = await as(owner.id).context();
    expect(ctx.memberId).toBe(ownerMemberId);
    expect(ctx.impersonation).toBeNull();
    expect(ctx.permissions).toContain('org.member.impersonate');
    expect(await auditActions()).toContainEqual(
      expect.objectContaining({
        action: 'member.impersonation_ended',
        actorType: 'MEMBER',
        actorMemberId: ownerMemberId,
        after: expect.objectContaining({ reason: 'STOPPED' }) as unknown,
      }),
    );
    // Stopping again is a harmless no-op.
    await as(owner.id).send('delete', '/impersonation').expect(204);
  });

  it('requires two-factor authentication and the owner permission', async () => {
    const noMfa = await as(owner.id, false).send('post', '/impersonation', {
      memberId: salesMemberId,
    });
    expect(errorCode(noMfa)).toBe('MFA_REQUIRED');
    // Admins manage members but cannot view as them.
    const byAdmin = await as(admin.id).send('post', '/impersonation', { memberId: salesMemberId });
    expect(errorCode(byAdmin)).toBe('FORBIDDEN');
    const bySales = await as(sales.id).send('post', '/impersonation', { memberId: ownerMemberId });
    expect(errorCode(bySales)).toBe('FORBIDDEN');
    expect(mail.sent).toHaveLength(0);
  });

  it('refuses yourself, other owners, inactive members and members of other organizations', async () => {
    const start = (memberId: string) => as(owner.id).send('post', '/impersonation', { memberId });
    expect(errorCode(await start(ownerMemberId))).toBe('INVALID_STATE');
    expect(errorCode(await start(coOwnerMemberId))).toBe('FORBIDDEN');
    expect(errorCode(await start(suspendedMemberId))).toBe('INVALID_STATE');
    expect(errorCode(await start(outsiderMemberId))).toBe('NOT_FOUND');
    expect(errorCode(await start('not-a-uuid'))).toBe('VALIDATION_FAILED');
  });

  it('applies only in its own organization', async () => {
    await as(owner.id).send('post', '/impersonation', { memberId: salesMemberId }).expect(201);
    // The other organization's owner is untouched and cannot see the session row.
    const otherOwnerId = (
      await withTenant(prisma, { organizationId: otherOrgId, userId: owner.id }, (tx) =>
        tx.organizationMember.findFirstOrThrow({
          where: { organizationId: otherOrgId },
          select: { userId: true },
        }),
      )
    ).userId;
    const otherCtx = await as(otherOwnerId).context(otherOrgId);
    expect(otherCtx.impersonation).toBeNull();
    const visible = await withTenant(
      prisma,
      { organizationId: otherOrgId, userId: otherOwnerId },
      (tx) => tx.impersonationSession.count(),
    );
    expect(visible).toBe(0);
  });

  it('ends an expired session by itself (audited as the system)', async () => {
    const now = Date.now();
    const expired = await withTenant(prisma, { organizationId: orgId, userId: owner.id }, (tx) =>
      tx.impersonationSession.create({
        data: {
          organizationId: orgId,
          actorMemberId: ownerMemberId,
          targetMemberId: salesMemberId,
          userSessionId: null,
          startedAt: new Date(now - 40 * 60_000),
          expiresAt: new Date(now - 10 * 60_000),
        },
      }),
    );
    const ctx = await as(owner.id).context();
    expect(ctx.memberId).toBe(ownerMemberId);
    expect(ctx.impersonation).toBeNull();
    expect((await sessions()).find((s) => s.id === expired.id)).toMatchObject({
      endReason: 'EXPIRED',
    });
    expect((await auditActions()).at(-1)).toMatchObject({
      action: 'member.impersonation_ended',
      actorType: 'SYSTEM',
    });
  });

  it('is bound to the sign-in session that started it', async () => {
    await withTenant(prisma, { organizationId: orgId, userId: owner.id }, (tx) =>
      tx.impersonationSession.create({
        data: {
          organizationId: orgId,
          actorMemberId: ownerMemberId,
          targetMemberId: salesMemberId,
          userSessionId: randomUUID(), // another device
          startedAt: new Date(),
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      }),
    );
    const ctx = await as(owner.id).context();
    expect(ctx.impersonation).toBeNull();
    expect(ctx.memberId).toBe(ownerMemberId);
  });

  it('ends when the member is suspended meanwhile', async () => {
    await as(owner.id).send('post', '/impersonation', { memberId: salesMemberId }).expect(201);
    await withTenant(prisma, { organizationId: orgId, userId: owner.id }, (tx) =>
      tx.organizationMember.update({ where: { id: salesMemberId }, data: { status: 'SUSPENDED' } }),
    );
    try {
      const ctx = await as(owner.id).context();
      expect(ctx.impersonation).toBeNull();
      expect((await sessions()).at(-1)).toMatchObject({ endReason: 'MEMBER_UNAVAILABLE' });
    } finally {
      await withTenant(prisma, { organizationId: orgId, userId: owner.id }, (tx) =>
        tx.organizationMember.update({ where: { id: salesMemberId }, data: { status: 'ACTIVE' } }),
      );
    }
  });

  it('keeps the session log append-only in the database', async () => {
    await as(owner.id).send('post', '/impersonation', { memberId: salesMemberId }).expect(201);
    await as(owner.id).send('delete', '/impersonation').expect(204);
    const last = (await sessions()).at(-1)!;
    const scope = { organizationId: orgId, userId: owner.id };
    await expect(
      withTenant(prisma, scope, (tx) =>
        tx.impersonationSession.update({
          where: { id: last.id },
          data: { endedAt: new Date(), endReason: 'EXPIRED' },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      withTenant(prisma, scope, (tx) => tx.impersonationSession.delete({ where: { id: last.id } })),
    ).rejects.toThrow();
  });
});
