import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApprovalRequestDto,
  ApprovalRuleDto,
  InventoryItemDto,
  ProjectDto,
  StockDocumentDetailDto,
  WarehouseDto,
} from '@buildora/shared';
import { withTenant, type TenantTx } from '../../../database/tenant.js';
import { uuidv7 } from '../../../shared/ids.js';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
  testPrisma,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Phase 7.3: the approvals engine, driven through stock adjustments (its first user).
 * Rules by amount and project, steps by role, distinct approvers, the "waiting for me"
 * inbox, withdrawal, rule CRUD, database guards and tenant isolation.
 */
describe.skipIf(!hasTestDatabase)('approvals engine (API)', () => {
  const app = buildDbTestApp();
  const users = { owner: '', inventory: '', construction: '', siteLead: '', reader: '', other: '' };
  let orgId = '';
  let otherOrgId = '';
  const roles: Record<string, string> = {};

  const call = (userId: string, org = orgId) => ({
    get: (path: string) =>
      request(app)
        .get(`/api/v1/organization${path}`)
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org),
    send: (method: 'post' | 'put' | 'delete', path: string, body: object = {}) =>
      withCsrf(request(app)[method](`/api/v1/organization${path}`))
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org)
        .send(body),
  });

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- callers name the response type
  function ok<T>(res: request.Response, status = 200): T {
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return res.body.data as T;
  }

  let projectA = '';
  let central: WarehouseDto;
  let siteA: WarehouseDto;
  let cement: InventoryItemDto;
  let largeRule: ApprovalRuleDto;

  /** An adjustment adding `qty` bags of cement at ₹400 into the given store. */
  const requestAdjustment = async (warehouseId: string, qty: string) =>
    ok<StockDocumentDetailDto>(
      await call(users.inventory).send('post', '/stock/adjustments', {
        warehouseId,
        reason: 'PHYSICAL_COUNT',
        documentDate: today(),
        lines: [{ itemId: cement.id, quantity: qty, direction: 'IN', unitCost: '400' }],
      }),
      201,
    );
  const approvalOf = async (doc: StockDocumentDetailDto, userId = users.owner) =>
    ok<ApprovalRequestDto>(await call(userId).get(`/approvals/${doc.approval?.id ?? ''}`));
  const decide = async (
    approval: ApprovalRequestDto,
    userId: string,
    body: { decision: 'APPROVE' | 'REJECT'; comment?: string } = { decision: 'APPROVE' },
  ) =>
    call(userId).send('post', `/approvals/${approval.id}/decision`, {
      ...body,
      version: approval.version,
    });
  const docStatus = async (doc: StockDocumentDetailDto) =>
    ok<StockDocumentDetailDto>(await call(users.owner).get(`/stock/documents/${doc.id}`)).status;
  const inbox = async (userId: string) =>
    ok<ApprovalRequestDto[]>(await call(userId).get('/approvals?scope=mine')).map(
      (r) => r.entityLabel,
    );

  beforeAll(async () => {
    const owner = await createUser('Asha Owner');
    const inventory = await createUser('Inder Inventory');
    const construction = await createUser('Charu Construction');
    const siteLead = await createUser('Sunil Site');
    const reader = await createUser('Rhea Reader');
    const other = await createUser('Other Approvals Owner');
    orgId = (await createOrganization(owner.id, 'Approval Builders')).id;
    otherOrgId = (await createOrganization(other.id, 'Other Approvals')).id;
    await addMember(orgId, owner.id, inventory.id, ['INVENTORY_MANAGER']);
    await addMember(orgId, owner.id, construction.id, ['CONSTRUCTION_MANAGER']);
    await addMember(orgId, owner.id, reader.id, ['READ_ONLY']);
    const siteLeadMember = await addMember(orgId, owner.id, siteLead.id, []);
    Object.assign(users, {
      owner: owner.id,
      inventory: inventory.id,
      construction: construction.id,
      siteLead: siteLead.id,
      reader: reader.id,
      other: other.id,
    });
    await withTenant(testPrisma(), { organizationId: orgId, userId: owner.id }, async (tx) => {
      for (const r of await tx.role.findMany({ select: { id: true, systemKey: true } })) {
        if (r.systemKey) roles[r.systemKey] = r.id;
      }
    });
    projectA = ok<ProjectDto>(
      await call(users.owner).send('post', '/projects', {
        name: 'Project Lake',
        code: 'LAKE',
        projectType: 'RESIDENTIAL',
      }),
      201,
    ).id;
    // The site lead is a Project Manager for project A only.
    await withTenant(testPrisma(), { organizationId: orgId, userId: owner.id }, async (tx) => {
      await tx.memberRole.create({
        data: {
          id: uuidv7(),
          organizationId: orgId,
          memberId: siteLeadMember,
          roleId: roles.PROJECT_MANAGER ?? '',
          projectId: projectA,
        },
      });
    });
    central = ok(
      await call(users.inventory).send('post', '/stock/warehouses', {
        code: 'CENTRAL',
        name: 'Central store',
      }),
      201,
    );
    siteA = ok(
      await call(users.inventory).send('post', '/stock/warehouses', {
        code: 'LAKE-SITE',
        name: 'Lake site store',
        projectId: projectA,
      }),
      201,
    );
    cement = ok(
      await call(users.inventory).send('post', '/stock/items', { name: 'Cement', unit: 'BAG' }),
      201,
    );
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('settings managers keep the rules; overlapping tiers and foreign roles are refused', async () => {
    expect((await call(users.reader).get('/approval-rules')).status).toBe(403);
    const input = {
      name: 'Large adjustments',
      entityType: 'STOCK_ADJUSTMENT',
      minAmount: '10000',
      projectId: null,
      steps: [{ roleId: roles.CONSTRUCTION_MANAGER }, { roleId: roles.ORG_OWNER }],
    };
    expect((await call(users.inventory).send('post', '/approval-rules', input)).status).toBe(403);
    largeRule = ok(await call(users.owner).send('post', '/approval-rules', input), 201);
    expect(largeRule).toMatchObject({
      minAmount: '10000.00',
      project: null,
      steps: [
        { stepNo: 1, role: { name: 'Construction Manager' } },
        { stepNo: 2, role: { name: 'Organization Owner' } },
      ],
    });
    const dup = await call(users.owner).send('post', '/approval-rules', {
      ...input,
      name: 'Again',
    });
    expect(dup.status).toBe(409);
    const foreignRole = await call(users.owner).send('post', '/approval-rules', {
      ...input,
      minAmount: '20000',
      steps: [{ roleId: uuidv7() }],
    });
    expect(foreignRole.status).toBe(422);

    ok(
      await call(users.owner).send('post', '/approval-rules', {
        name: 'Lake site',
        entityType: 'STOCK_ADJUSTMENT',
        minAmount: '0',
        projectId: projectA,
        steps: [{ roleId: roles.PROJECT_MANAGER }],
      }),
      201,
    );
    const list = ok<ApprovalRuleDto[]>(await call(users.owner).get('/approval-rules'));
    expect(list.map((r) => r.name).sort()).toEqual(['Lake site', 'Large adjustments']);
  });

  it('below every threshold one person with the approve permission decides', async () => {
    const doc = await requestAdjustment(central.id, '10'); // ₹4,000
    expect(doc.approval).toMatchObject({
      status: 'PENDING',
      ruleName: null,
      amount: '4000.00',
      currentStep: 1,
      canAct: false,
      steps: [{ approverLabel: 'Anyone who may approve stock adjustments', status: 'PENDING' }],
    });
    // Construction may not approve adjustments, so it is not theirs to see.
    expect(
      (await call(users.construction).get(`/approvals/${doc.approval?.id ?? ''}`)).status,
    ).toBe(404);
    const approval = await approvalOf(doc);
    expect(approval.canAct).toBe(true);
    ok(await decide(approval, users.owner));
    expect(await docStatus(doc)).toBe('POSTED');
  });

  it('a large adjustment needs each step in turn, from different people', async () => {
    const doc = await requestAdjustment(central.id, '120'); // ₹48,000
    expect(doc.approval).toMatchObject({ ruleName: 'Large adjustments', amount: '48000.00' });
    expect(doc.approval?.steps.map((s) => s.status)).toEqual(['PENDING', 'WAITING']);
    expect(await inbox(users.construction)).toContain(doc.documentNumber);
    expect(await inbox(users.owner)).not.toContain(doc.documentNumber);
    expect(
      ok<{ waitingForMe: number }>(await call(users.construction).get('/approvals/count')),
    ).toEqual({ waitingForMe: 1 });

    const first = await approvalOf(doc);
    expect((await decide(first, users.owner)).status).toBe(403); // not their step yet
    expect((await decide(first, users.inventory)).status).toBe(403); // the requester
    const afterFirst = ok<ApprovalRequestDto>(await decide(first, users.construction));
    expect(afterFirst).toMatchObject({ status: 'PENDING', currentStep: 2 });
    expect(afterFirst.steps[0]?.actedBy?.name).toBe('Charu Construction');
    expect(await docStatus(doc)).toBe('PENDING_APPROVAL');
    expect((await decide(first, users.owner)).status).toBe(409); // stale version
    expect(await inbox(users.owner)).toContain(doc.documentNumber);

    const done = ok<ApprovalRequestDto>(await decide(afterFirst, users.owner));
    expect(done).toMatchObject({ status: 'APPROVED', currentStep: null });
    expect(await docStatus(doc)).toBe('POSTED');
    expect((await decide(done, users.owner)).status).toBe(422); // already decided
  });

  it('a project rule wins for its project; a project-scoped role decides there', async () => {
    const doc = await requestAdjustment(siteA.id, '100'); // ₹40,000, still the project rule
    expect(doc.approval).toMatchObject({ ruleName: 'Lake site', project: { id: projectA } });
    expect(await inbox(users.siteLead)).toEqual([doc.documentNumber]);
    ok(await decide(await approvalOf(doc), users.siteLead));
    expect(await docStatus(doc)).toBe('POSTED');
  });

  it('a rejection at any step ends it; a withdrawal cancels it', async () => {
    const doc = await requestAdjustment(central.id, '50');
    const approval = await approvalOf(doc);
    expect((await decide(approval, users.construction, { decision: 'REJECT' })).status).toBe(422);
    const rejected = ok<ApprovalRequestDto>(
      await decide(approval, users.construction, { decision: 'REJECT', comment: 'Count again' }),
    );
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.steps.map((s) => s.status)).toEqual(['REJECTED', 'CANCELLED']);
    const rejectedDoc = ok<StockDocumentDetailDto>(
      await call(users.owner).get(`/stock/documents/${doc.id}`),
    );
    expect(rejectedDoc).toMatchObject({ status: 'REJECTED', rejectionReason: 'Count again' });

    const second = await requestAdjustment(central.id, '30');
    ok(
      await call(users.inventory).send('post', `/stock/documents/${second.id}/withdraw`, {
        version: second.version,
      }),
    );
    const cancelled = await approvalOf(second);
    expect(cancelled.status).toBe('CANCELLED');
    expect((await decide(cancelled, users.construction)).status).toBe(422);
    expect(await inbox(users.construction)).not.toContain(second.documentNumber);
  });

  it('rule edits apply to new requests only; archived rules stop applying', async () => {
    const open = await requestAdjustment(central.id, '40');
    const stale = await call(users.owner).send('put', `/approval-rules/${largeRule.id}`, {
      name: 'Large adjustments',
      entityType: 'STOCK_ADJUSTMENT',
      minAmount: '10000',
      projectId: null,
      steps: [{ roleId: roles.ORG_OWNER }],
      version: largeRule.version + 1,
    });
    expect(stale.status).toBe(409);
    const updated = ok<ApprovalRuleDto>(
      await call(users.owner).send('put', `/approval-rules/${largeRule.id}`, {
        name: 'Large adjustments',
        entityType: 'STOCK_ADJUSTMENT',
        minAmount: '10000',
        projectId: null,
        steps: [{ roleId: roles.ORG_OWNER }],
        version: largeRule.version,
      }),
    );
    expect(updated.steps).toHaveLength(1);
    expect((await approvalOf(open)).steps).toHaveLength(2);
    const after = await requestAdjustment(central.id, '40');
    expect(after.approval?.steps).toHaveLength(1);

    expect(
      (await call(users.owner).send('post', `/approval-rules/${largeRule.id}/archive`)).status,
    ).toBe(204);
    const fallback = await requestAdjustment(central.id, '40');
    expect(fallback.approval?.ruleName).toBeNull();
  });

  it('settings managers see all requests; others only their own and their steps', async () => {
    expect((await call(users.inventory).get('/approvals?scope=all')).status).toBe(403);
    const all = ok<ApprovalRequestDto[]>(await call(users.owner).get('/approvals?scope=all'));
    const mine = ok<ApprovalRequestDto[]>(
      await call(users.inventory).get('/approvals?scope=requested'),
    );
    expect(mine).toHaveLength(all.length);
    expect(
      ok<ApprovalRequestDto[]>(await call(users.reader).get('/approvals?scope=requested')),
    ).toEqual([]);
  });

  it('a role used by an approval rule cannot be deleted', async () => {
    const role = ok<{ id: string }>(
      await call(users.owner).send('post', '/roles', {
        name: 'Store auditor',
        permissions: ['approval.act', 'inventory.view'],
      }),
      201,
    );
    ok(
      await call(users.owner).send('post', '/approval-rules', {
        name: 'Audited',
        entityType: 'PURCHASE_ORDER',
        minAmount: '0',
        projectId: null,
        steps: [{ roleId: role.id }],
      }),
      201,
    );
    const res = await call(users.owner).send('delete', `/roles/${role.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/approval rule/);
  });

  it('the database keeps decided requests and steps as they are', async () => {
    const doc = await requestAdjustment(central.id, '5');
    const approval = await approvalOf(doc);
    const step = approval.steps[0];
    const db = <T>(fn: (tx: TenantTx) => Promise<T>) =>
      withTenant(testPrisma(), { organizationId: orgId, userId: users.owner }, fn);

    const requester = await db((tx) =>
      tx.approvalRequest.findFirstOrThrow({
        where: { id: approval.id },
        select: { requestedByMemberId: true },
      }),
    );
    await expect(
      db((tx) =>
        tx.approvalRequestStep.updateMany({
          where: { requestId: approval.id, stepNo: 1 },
          data: {
            status: 'APPROVED',
            actedByMemberId: requester.requestedByMemberId,
            actedAt: new Date(),
          },
        }),
      ),
    ).rejects.toThrow(/nobody approves their own request/);
    await expect(
      db((tx) =>
        tx.approvalRequest.updateMany({ where: { id: approval.id }, data: { entityLabel: 'X' } }),
      ),
    ).rejects.toThrow(/cannot change/);

    ok(await decide(approval, users.owner));
    await expect(
      db((tx) =>
        tx.approvalRequestStep.updateMany({
          where: { requestId: approval.id, stepNo: step?.stepNo ?? 1 },
          data: { comment: 'edited later' },
        }),
      ),
    ).rejects.toThrow(/a decided approval step cannot change/);
    await expect(
      db((tx) =>
        tx.approvalRequest.updateMany({
          where: { id: approval.id },
          data: { status: 'PENDING', decidedAt: null, currentStep: 1 },
        }),
      ),
    ).rejects.toThrow(/cannot change/);
  });

  it('another organization sees none of it and cannot use its ids', async () => {
    const doc = await requestAdjustment(central.id, '2');
    const id = doc.approval?.id ?? '';
    const other = call(users.other, otherOrgId);
    expect((await other.get(`/approvals/${id}`)).status).toBe(404);
    expect(ok<ApprovalRequestDto[]>(await other.get('/approvals?scope=all'))).toEqual([]);
    expect(ok<ApprovalRuleDto[]>(await other.get('/approval-rules'))).toEqual([]);
    expect(
      (await other.send('post', `/approvals/${id}/decision`, { decision: 'APPROVE', version: 1 }))
        .status,
    ).toBe(404);
    expect((await other.send('post', `/approval-rules/${largeRule.id}/archive`)).status).toBe(404);
    expect(await docStatus(doc)).toBe('PENDING_APPROVAL');
  });
});
