import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../../database/tenant.js';
import { uuidv7 } from '../../../shared/ids.js';
import { BrowserClient, buildAuthTestApp, tokenFromMail } from '../../../test/auth-client.js';
import { disconnectTestClients, testPrisma } from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';

const PASSWORD = 'correct horse battery staple';

/** Invitations, membership management and privilege-escalation guards (SEC-PE). */
describe.skipIf(!hasTestDatabase)('invitations & members (API)', () => {
  let ctx: ReturnType<typeof buildAuthTestApp>;
  const email = () => `inv-${uuidv7().slice(-12)}@test.buildora.local`;

  async function userWithClient(address = email()) {
    const client = await new BrowserClient(ctx.app).init();
    await client.post('/api/v1/auth/register', {
      fullName: `User ${address.slice(4, 10)}`,
      email: address,
      password: PASSWORD,
    });
    await client.post('/api/v1/auth/email/verify', { token: tokenFromMail(ctx.mailbox, address) });
    await client.post('/api/v1/auth/login', { email: address, password: PASSWORD });
    return { client, email: address };
  }

  async function orgWithOwner() {
    const owner = await userWithClient();
    const res = await owner.client.post('/api/v1/organizations', {
      name: 'Invite Co',
      slug: `inv-${uuidv7().slice(-10)}`,
    });
    expect(res.status).toBe(201);
    const orgId = res.body.data.id as string;
    const roles = await owner.client
      .get('/api/v1/organization/roles')
      .set('X-Organization-Id', orgId);
    const roleId = (key: string) =>
      (roles.body.data as { id: string; systemKey: string }[]).find((r) => r.systemKey === key)!.id;
    return { owner, orgId, roleId };
  }

  /** Invite `address` with `roleKeys` as `inviter`, then accept as a new signed-in user. */
  async function join(org: Awaited<ReturnType<typeof orgWithOwner>>, roleKeys: string[]) {
    const address = email();
    const invite = await org.owner.client
      .post('/api/v1/organization/invitations', {
        email: address,
        roleIds: roleKeys.map(org.roleId),
      })
      .set('X-Organization-Id', org.orgId);
    expect(invite.status).toBe(201);
    // Read the invitation token BEFORE registering (registration sends a newer email).
    const invitationToken = tokenFromMail(ctx.mailbox, address);
    const member = await userWithClient(address);
    const accept = await member.client.post(`/api/v1/invitations/${invitationToken}/accept`);
    expect(accept.status).toBe(200);
    const list = await org.owner.client
      .get('/api/v1/organization/members')
      .set('X-Organization-Id', org.orgId);
    const memberId = (list.body.data as { id: string; email: string }[]).find(
      (m) => m.email === address,
    )!.id;
    return { ...member, memberId };
  }

  beforeAll(() => {
    ctx = buildAuthTestApp();
  });
  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('invitation lifecycle', () => {
    it('owner invites; the link previews publicly; the invitee registers (pre-verified) and joins', async () => {
      const org = await orgWithOwner();
      const address = email();
      const invite = await org.owner.client
        .post('/api/v1/organization/invitations', {
          email: address,
          roleIds: [org.roleId('SALES_EXECUTIVE')],
        })
        .set('X-Organization-Id', org.orgId);
      expect(invite.status).toBe(201);
      expect(invite.body.data.roles).toEqual(['Sales Executive']);
      const token = tokenFromMail(ctx.mailbox, address);

      const preview = await request(ctx.app).get(`/api/v1/invitations/${token}`);
      expect(preview.status).toBe(200);
      expect(preview.body.data).toMatchObject({ organizationName: 'Invite Co', email: address });

      // Registering from the invitation link proves the email: no verification email needed.
      const invitee = await new BrowserClient(ctx.app).init();
      await invitee.post('/api/v1/auth/register', {
        fullName: 'New Hire',
        email: address,
        password: PASSWORD,
        invitationToken: token,
      });
      expect(ctx.mailbox.sent.filter((m) => m.to === address).map((m) => m.subject)).not.toContain(
        'Verify your email for Buildora',
      );
      await invitee.post('/api/v1/auth/login', { email: address, password: PASSWORD });

      const accepted = await invitee.post(`/api/v1/invitations/${token}/accept`);
      expect(accepted.status).toBe(200);
      expect(accepted.body.data.organizationId).toBe(org.orgId);

      const context = await invitee.get(`/api/v1/me/organizations/${org.orgId}/context`);
      expect(context.body.data.roles).toEqual(['Sales Executive']);
      expect((await invitee.post(`/api/v1/invitations/${token}/accept`)).status).toBe(400); // single use
    });

    it('an invitation can only be accepted by the invited email address', async () => {
      const org = await orgWithOwner();
      const address = email();
      await org.owner.client
        .post('/api/v1/organization/invitations', {
          email: address,
          roleIds: [org.roleId('READ_ONLY')],
        })
        .set('X-Organization-Id', org.orgId);
      const stranger = await userWithClient();
      const res = await stranger.client.post(
        `/api/v1/invitations/${tokenFromMail(ctx.mailbox, address)}/accept`,
      );
      expect(res.status).toBe(403);
    });

    it('revoked and unknown invitation links are rejected', async () => {
      const org = await orgWithOwner();
      const address = email();
      const invite = await org.owner.client
        .post('/api/v1/organization/invitations', {
          email: address,
          roleIds: [org.roleId('READ_ONLY')],
        })
        .set('X-Organization-Id', org.orgId);
      const token = tokenFromMail(ctx.mailbox, address);
      const revoke = await org.owner.client
        .delete(`/api/v1/organization/invitations/${invite.body.data.id as string}`)
        .set('X-Organization-Id', org.orgId);
      expect(revoke.status).toBe(204);
      expect((await request(ctx.app).get(`/api/v1/invitations/${token}`)).status).toBe(400);
      expect((await request(ctx.app).get(`/api/v1/invitations/${'x'.repeat(43)}`)).status).toBe(
        400,
      );
    });

    it('invitations of one organization are invisible to another (RLS)', async () => {
      const a = await orgWithOwner();
      const b = await orgWithOwner();
      await a.owner.client
        .post('/api/v1/organization/invitations', {
          email: email(),
          roleIds: [a.roleId('READ_ONLY')],
        })
        .set('X-Organization-Id', a.orgId);
      const rows = await withTenant(
        testPrisma(),
        { organizationId: b.orgId, userId: uuidv7() },
        (tx) => tx.organizationInvitation.findMany(),
      );
      expect(rows.every((r) => r.organizationId === b.orgId)).toBe(true);
      expect(rows).toHaveLength(0);
    });

    it('enforces the plan member limit (Trial: 5 including pending invitations)', async () => {
      const org = await orgWithOwner();
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) {
        const res = await org.owner.client
          .post('/api/v1/organization/invitations', {
            email: email(),
            roleIds: [org.roleId('READ_ONLY')],
          })
          .set('X-Organization-Id', org.orgId);
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 4)).toEqual([201, 201, 201, 201]);
      expect(statuses[4]).toBe(409);
    });
  });

  describe('privilege escalation guards', () => {
    it('PE-01: an Admin cannot grant the Owner role', async () => {
      const org = await orgWithOwner();
      const admin = await join(org, ['ADMIN']);
      const res = await admin.client
        .post('/api/v1/organization/invitations', {
          email: email(),
          roleIds: [org.roleId('ORG_OWNER')],
        })
        .set('X-Organization-Id', org.orgId);
      expect(res.status).toBe(403);
    });

    it('PE-03: nobody can grant permissions they do not hold', async () => {
      const org = await orgWithOwner();
      // HR Manager can see members but has no finance permissions and no invite permission.
      const hr = await join(org, ['HR_MANAGER']);
      const denied = await hr.client
        .post('/api/v1/organization/invitations', {
          email: email(),
          roleIds: [org.roleId('ACCOUNTANT')],
        })
        .set('X-Organization-Id', org.orgId);
      expect(denied.status).toBe(403);

      // Give HR the invite permission via a custom role, but still no finance permissions.
      const roleId = uuidv7();
      await withTenant(
        testPrisma(),
        { organizationId: org.orgId, userId: uuidv7() },
        async (tx) => {
          await tx.role.create({
            data: { id: roleId, organizationId: org.orgId, name: `Inviter ${roleId.slice(-6)}` },
          });
          await tx.rolePermission.create({
            data: { organizationId: org.orgId, roleId, permissionKey: 'org.member.invite' },
          });
          await tx.memberRole.create({
            data: { organizationId: org.orgId, memberId: hr.memberId, roleId },
          });
        },
      );
      const escalation = await hr.client
        .post('/api/v1/organization/invitations', {
          email: email(),
          roleIds: [org.roleId('ACCOUNTANT')],
        })
        .set('X-Organization-Id', org.orgId);
      expect(escalation.status).toBe(403);
      expect(escalation.body.error.message).toMatch(/permissions you do not have/);
    });

    it('PE-02: members cannot change their own roles or status', async () => {
      const org = await orgWithOwner();
      const admin = await join(org, ['ADMIN']);
      const self = await admin.client
        .put(`/api/v1/organization/members/${admin.memberId}/roles`, {
          roleIds: [org.roleId('ORG_OWNER')],
        })
        .set('X-Organization-Id', org.orgId);
      expect(self.status).toBe(403);
    });

    it('only an Owner can change an Owner', async () => {
      const org = await orgWithOwner();
      const admin = await join(org, ['ADMIN']);
      const ownerMember = (
        await org.owner.client
          .get('/api/v1/organization/members')
          .set('X-Organization-Id', org.orgId)
      ).body.data.find((m: { email: string }) => m.email === org.owner.email);
      const res = await admin.client
        .patch(`/api/v1/organization/members/${ownerMember.id as string}`, { status: 'SUSPENDED' })
        .set('X-Organization-Id', org.orgId);
      expect(res.status).toBe(403);
    });
  });

  describe('member management', () => {
    it('suspending a member ends their access on the next request; reactivating restores it', async () => {
      const org = await orgWithOwner();
      const member = await join(org, ['READ_ONLY']);
      const ctxUrl = `/api/v1/me/organizations/${org.orgId}/context`;
      expect((await member.client.get(ctxUrl)).status).toBe(200);

      const suspend = await org.owner.client
        .patch(`/api/v1/organization/members/${member.memberId}`, { status: 'SUSPENDED' })
        .set('X-Organization-Id', org.orgId);
      expect(suspend.status).toBe(204);
      expect((await member.client.get(ctxUrl)).status).toBe(404);

      await org.owner.client
        .patch(`/api/v1/organization/members/${member.memberId}`, { status: 'ACTIVE' })
        .set('X-Organization-Id', org.orgId);
      expect((await member.client.get(ctxUrl)).status).toBe(200);
    });

    it('changing roles changes permissions immediately', async () => {
      const org = await orgWithOwner();
      const member = await join(org, ['READ_ONLY']);
      const members = () =>
        member.client.get('/api/v1/organization/members').set('X-Organization-Id', org.orgId);
      expect((await members()).status).toBe(403);
      const res = await org.owner.client
        .put(`/api/v1/organization/members/${member.memberId}/roles`, {
          roleIds: [org.roleId('HR_MANAGER')],
        })
        .set('X-Organization-Id', org.orgId);
      expect(res.status).toBe(204);
      expect((await members()).status).toBe(200);
    });

    it('removing a member hides them from the list and revokes access', async () => {
      const org = await orgWithOwner();
      const member = await join(org, ['READ_ONLY']);
      const res = await org.owner.client
        .delete(`/api/v1/organization/members/${member.memberId}`)
        .set('X-Organization-Id', org.orgId);
      expect(res.status).toBe(204);
      const list = await org.owner.client
        .get('/api/v1/organization/members')
        .set('X-Organization-Id', org.orgId);
      expect(list.body.data.map((m: { id: string }) => m.id)).not.toContain(member.memberId);
      expect(
        (await member.client.get(`/api/v1/me/organizations/${org.orgId}/context`)).status,
      ).toBe(404);
    });

    it('new organizations start a 14-day trial', async () => {
      const org = await orgWithOwner();
      const sub = await withTenant(
        testPrisma(),
        { organizationId: org.orgId, userId: uuidv7() },
        (tx) =>
          tx.organizationSubscription.findFirstOrThrow({
            select: { status: true, trialEndsAt: true, plan: { select: { code: true } } },
          }),
      );
      expect(sub.status).toBe('TRIALING');
      expect(sub.plan.code).toBe('TRIAL');
      const days = ((sub.trialEndsAt?.getTime() ?? 0) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(13.9);
      expect(days).toBeLessThanOrEqual(14);
    });
  });
});
