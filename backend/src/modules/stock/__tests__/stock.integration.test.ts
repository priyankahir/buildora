import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  InventoryItemDto,
  ProjectConsumptionDto,
  ProjectDto,
  StockBalanceDto,
  StockDocumentDetailDto,
  StockLedgerEntryDto,
  WarehouseDto,
} from '@buildora/shared';
import { withTenant } from '../../../database/tenant.js';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
  testPrisma,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/**
 * Phase 7.2: materials inventory. One scenario, step by step, with exact values for the
 * weighted average cost: opening stock → issues → a second purchase at another rate →
 * returns → transfer → site store issue; then failures, concurrency, four-eyes,
 * the append-only ledger and tenant isolation.
 */
describe.skipIf(!hasTestDatabase)('materials inventory (API)', () => {
  const app = buildDbTestApp();
  const users = { owner: '', inventory: '', construction: '', reader: '', otherOwner: '' };
  let orgId = '';
  let otherOrgId = '';

  const as = (userId: string, org = orgId) => ({
    get: (path: string) =>
      request(app)
        .get(`/api/v1/organization/stock${path}`)
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org),
    send: (method: 'post' | 'put', path: string, body: object = {}) =>
      withCsrf(request(app)[method](`/api/v1/organization/stock${path}`))
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org)
        .send(body),
  });

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- callers name the response type
  function ok<T>(res: request.Response, status = 201): T {
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return res.body.data as T;
  }

  async function createProject(code: string): Promise<string> {
    const res = await withCsrf(request(app).post('/api/v1/organization/projects'))
      .set(TEST_USER_HEADER, users.owner)
      .set('X-Organization-Id', orgId)
      .send({ name: `Project ${code}`, code, projectType: 'RESIDENTIAL' });
    return ok<ProjectDto>(res).id;
  }

  async function balance(warehouseId: string, itemId: string) {
    const rows = ok<StockBalanceDto[]>(
      await as(users.reader).get(`/balances?warehouseId=${warehouseId}&includeEmpty=true`),
      200,
    );
    const row = rows.find((r) => r.item.id === itemId);
    return row ? { quantity: row.quantity, value: row.value, avg: row.averageCost } : null;
  }

  const getDoc = async (id: string) =>
    ok<StockDocumentDetailDto>(await as(users.owner).get(`/documents/${id}`), 200);

  /** Decides an adjustment through the approvals engine (Phase 7.3). */
  async function decide(
    doc: StockDocumentDetailDto,
    userId = users.owner,
    body: { decision: 'APPROVE' | 'REJECT'; comment?: string } = { decision: 'APPROVE' },
  ) {
    const approval = (await getDoc(doc.id)).approval;
    expect(approval).not.toBeNull();
    return withCsrf(
      request(app).post(`/api/v1/organization/approvals/${approval?.id ?? ''}/decision`),
    )
      .set(TEST_USER_HEADER, userId)
      .set('X-Organization-Id', orgId)
      .send({ ...body, version: approval?.version });
  }
  const approve = (doc: StockDocumentDetailDto, userId = users.owner) => decide(doc, userId);

  let projectA = '';
  let projectB = '';
  let cement: InventoryItemDto;
  let steel: InventoryItemDto;
  let main: WarehouseDto;
  let siteA: WarehouseDto;

  beforeAll(async () => {
    const owner = await createUser('Omkar Owner');
    const inventory = await createUser('Isha Inventory');
    const construction = await createUser('Chetan Construction');
    const reader = await createUser('Rohan Reader');
    const otherOwner = await createUser('Other Stock Owner');
    orgId = (await createOrganization(owner.id, 'Stock Builders')).id;
    otherOrgId = (await createOrganization(otherOwner.id, 'Other Stock')).id;
    await addMember(orgId, owner.id, inventory.id, ['INVENTORY_MANAGER']);
    await addMember(orgId, owner.id, construction.id, ['CONSTRUCTION_MANAGER']);
    await addMember(orgId, owner.id, reader.id, ['READ_ONLY']);
    Object.assign(users, {
      owner: owner.id,
      inventory: inventory.id,
      construction: construction.id,
      reader: reader.id,
      otherOwner: otherOwner.id,
    });
    projectA = await createProject('SKY');
    projectB = await createProject('OAK');
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('creates items with gapless codes; names are unique among active items', async () => {
    cement = ok(
      await as(users.inventory).send('post', '/items', {
        name: 'Cement OPC 53',
        category: 'Cement',
        unit: 'BAG',
        reorderLevel: '50',
      }),
    );
    steel = ok(
      await as(users.inventory).send('post', '/items', { name: 'TMT bar 12mm', unit: 'TONNE' }),
    );
    expect(cement.itemCode).toBe('ITM-00001');
    expect(steel.itemCode).toBe('ITM-00002');
    expect(cement.totalQuantity).toBe('0.000');
    expect(cement.lowStock).toBe(true);

    const dup = await as(users.inventory).send('post', '/items', {
      name: 'cement opc 53',
      unit: 'BAG',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.details[0].field).toBe('name');

    expect((await as(users.reader).send('post', '/items', { name: 'X', unit: 'BAG' })).status).toBe(
      403,
    );
  });

  it('creates a central store and a site store; codes are unique', async () => {
    main = ok(
      await as(users.inventory).send('post', '/warehouses', {
        code: 'main',
        name: 'Central store',
      }),
    );
    siteA = ok(
      await as(users.inventory).send('post', '/warehouses', {
        code: 'SKY-SITE',
        name: 'Skyline site store',
        projectId: projectA,
      }),
    );
    expect(main.code).toBe('MAIN');
    expect(siteA.project?.id).toBe(projectA);
    const dup = await as(users.inventory).send('post', '/warehouses', {
      code: 'MAIN',
      name: 'Again',
    });
    expect(dup.status).toBe(409);
  });

  it('opening stock waits for someone other than the requester', async () => {
    const adj = ok<StockDocumentDetailDto>(
      await as(users.inventory).send('post', '/adjustments', {
        warehouseId: main.id,
        reason: 'OPENING_STOCK',
        documentDate: daysAgo(3),
        lines: [
          { itemId: cement.id, quantity: '100', direction: 'IN', unitCost: '420' },
          { itemId: steel.id, quantity: '2.5', direction: 'IN', unitCost: '58000' },
        ],
      }),
    );
    expect(adj.documentNumber).toBe('ADJ-00001');
    expect(adj.status).toBe('PENDING_APPROVAL');
    expect(await balance(main.id, cement.id)).toBeNull();

    const self = await approve(adj, users.inventory);
    expect(self.status).toBe(403);
    // The database refuses it too, whatever the application does.
    await expect(
      withTenant(testPrisma(), { organizationId: orgId, userId: users.inventory }, async (tx) => {
        const doc = await tx.stockDocument.findFirstOrThrow({ where: { id: adj.id } });
        await tx.stockDocument.update({
          where: { id: adj.id },
          data: {
            status: 'REJECTED',
            rejectionReason: 'x',
            decidedByMemberId: doc.requestedByMemberId,
            decidedAt: new Date(),
          },
        });
      }),
    ).rejects.toThrow(/stock_documents_four_eyes/);

    expect(adj.approval).toMatchObject({ status: 'PENDING', ruleName: null, canAct: false });
    ok(await approve(adj), 200);
    const posted = await getDoc(adj.id);
    expect(posted.status).toBe('POSTED');
    expect(posted.approval?.status).toBe('APPROVED');
    expect(posted.totalValue).toBe('187000.00');
    expect(posted.lines.map((l) => l.value)).toEqual(['42000.00', '145000.00']);
    expect(await balance(main.id, cement.id)).toEqual({
      quantity: '100.000',
      value: '42000.00',
      avg: '420.0000',
    });
  });

  it('issues to a project at average cost; too much fails and writes nothing', async () => {
    const issue = ok<StockDocumentDetailDto>(
      await as(users.construction).send('post', '/issues', {
        warehouseId: main.id,
        projectId: projectA,
        documentDate: daysAgo(2),
        lines: [{ itemId: cement.id, quantity: '30' }],
      }),
    );
    expect(issue.documentNumber).toBe('ISS-00001');
    expect(issue.totalValue).toBe('12600.00');
    expect(issue.lines[0]?.unitCost).toBe('420.0000');

    const tooMuch = await as(users.construction).send('post', '/issues', {
      warehouseId: main.id,
      projectId: projectA,
      documentDate: daysAgo(2),
      lines: [{ itemId: cement.id, quantity: '200' }],
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(tooMuch.body.error.details[0]).toMatchObject({ field: 'lines[0].quantity' });
    expect(await balance(main.id, cement.id)).toMatchObject({
      quantity: '70.000',
      value: '29400.00',
    });
  });

  it('a purchase at another rate moves the average; numbers stay gapless', async () => {
    const adj = ok<StockDocumentDetailDto>(
      await as(users.inventory).send('post', '/adjustments', {
        warehouseId: main.id,
        reason: 'PHYSICAL_COUNT',
        documentDate: daysAgo(2),
        lines: [{ itemId: cement.id, quantity: '50', direction: 'IN', unitCost: '450' }],
      }),
    );
    ok(await approve(adj), 200);
    expect(await balance(main.id, cement.id)).toEqual({
      quantity: '120.000',
      value: '51900.00',
      avg: '432.5000',
    });

    const issue = ok<StockDocumentDetailDto>(
      await as(users.construction).send('post', '/issues', {
        warehouseId: main.id,
        projectId: projectA,
        documentDate: daysAgo(1),
        lines: [{ itemId: cement.id, quantity: '40' }],
      }),
    );
    // The failed issue above did not use up a number.
    expect(issue.documentNumber).toBe('ISS-00002');
    expect(issue.totalValue).toBe('17300.00');
  });

  it('returns are valued at what the project was charged, up to what it received', async () => {
    const tooMuch = await as(users.construction).send('post', '/returns', {
      warehouseId: main.id,
      projectId: projectA,
      documentDate: daysAgo(1),
      lines: [{ itemId: cement.id, quantity: '100' }],
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.code).toBe('INSUFFICIENT_STOCK');

    const nothingIssued = await as(users.construction).send('post', '/returns', {
      warehouseId: main.id,
      projectId: projectB,
      documentDate: daysAgo(1),
      lines: [{ itemId: cement.id, quantity: '1' }],
    });
    expect(nothingIssued.status).toBe(409);

    const ret = ok<StockDocumentDetailDto>(
      await as(users.construction).send('post', '/returns', {
        warehouseId: main.id,
        projectId: projectA,
        documentDate: daysAgo(1),
        lines: [{ itemId: cement.id, quantity: '10' }],
      }),
    );
    // 70 bags issued for 29,900.00 → 10 bags = 4,271.43
    expect(ret.documentNumber).toBe('RET-00001');
    expect(ret.totalValue).toBe('4271.43');
    expect(await balance(main.id, cement.id)).toMatchObject({
      quantity: '90.000',
      value: '38871.43',
    });
  });

  it('transfers move the same value out and in', async () => {
    const trf = ok<StockDocumentDetailDto>(
      await as(users.inventory).send('post', '/transfers', {
        warehouseId: main.id,
        toWarehouseId: siteA.id,
        documentDate: daysAgo(1),
        lines: [{ itemId: cement.id, quantity: '20' }],
      }),
    );
    expect(trf.totalValue).toBe('8638.10');
    expect(await balance(main.id, cement.id)).toMatchObject({
      quantity: '70.000',
      value: '30233.33',
    });
    expect(await balance(siteA.id, cement.id)).toMatchObject({
      quantity: '20.000',
      value: '8638.10',
    });

    const same = await as(users.inventory).send('post', '/transfers', {
      warehouseId: main.id,
      toWarehouseId: main.id,
      documentDate: daysAgo(1),
      lines: [{ itemId: cement.id, quantity: '1' }],
    });
    expect(same.status).toBe(422);
  });

  it('a site store serves only its project; the whole quantity takes the whole value', async () => {
    const wrong = await as(users.construction).send('post', '/issues', {
      warehouseId: siteA.id,
      projectId: projectB,
      documentDate: daysAgo(1),
      lines: [{ itemId: cement.id, quantity: '1' }],
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.details[0].field).toBe('warehouseId');

    const all = ok<StockDocumentDetailDto>(
      await as(users.construction).send('post', '/issues', {
        warehouseId: siteA.id,
        projectId: projectA,
        documentDate: daysAgo(0),
        lines: [{ itemId: cement.id, quantity: '20' }],
      }),
    );
    expect(all.totalValue).toBe('8638.10');
    expect(await balance(siteA.id, cement.id)).toEqual({
      quantity: '0.000',
      value: '0.00',
      avg: null,
    });
  });

  it('reports project consumption and the item ledger', async () => {
    const rows = ok<ProjectConsumptionDto[]>(
      await as(users.reader).get(`/consumption?projectId=${projectA}`),
      200,
    );
    expect(rows).toEqual([
      {
        item: expect.objectContaining({ id: cement.id }),
        issuedQuantity: '90.000',
        returnedQuantity: '10.000',
        netQuantity: '80.000',
        netValue: '34266.67',
      },
    ]);

    const ledger = ok<StockLedgerEntryDto[]>(
      await as(users.reader).get(`/ledger?itemId=${cement.id}&warehouseId=${main.id}`),
      200,
    );
    // Opening, issue, purchase, issue, return, transfer out — newest first.
    expect(ledger.map((e) => e.type)).toEqual([
      'TRANSFER_OUT',
      'RETURN',
      'ISSUE',
      'ADJUSTMENT',
      'ISSUE',
      'ADJUSTMENT',
    ]);
    expect(ledger.map((e) => e.balanceAfter)).toEqual([
      '70.000',
      '90.000',
      '80.000',
      '120.000',
      '70.000',
      '100.000',
    ]);

    const item = ok<InventoryItemDto>(await as(users.reader).get(`/items/${cement.id}`), 200);
    expect(item.totalQuantity).toBe('70.000');
    expect(item.lowStock).toBe(false);
  });

  it('two issues racing for the same stock: one wins, stock never goes negative', async () => {
    const issue = () =>
      as(users.construction).send('post', '/issues', {
        warehouseId: main.id,
        projectId: projectB,
        documentDate: daysAgo(0),
        lines: [{ itemId: steel.id, quantity: '1.5' }],
      });
    const results = await Promise.all([issue(), issue()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await balance(main.id, steel.id)).toMatchObject({
      quantity: '1.000',
      value: '58000.00',
    });
  });

  it('the ledger is append-only', async () => {
    await expect(
      withTenant(
        testPrisma(),
        { organizationId: orgId, userId: users.owner },
        (tx) =>
          tx.$executeRaw`UPDATE stock_transactions SET quantity = 0 WHERE organization_id = ${orgId}::uuid`,
      ),
    ).rejects.toThrow();
    await expect(
      withTenant(
        testPrisma(),
        { organizationId: orgId, userId: users.owner },
        (tx) =>
          tx.$executeRaw`DELETE FROM stock_transactions WHERE organization_id = ${orgId}::uuid`,
      ),
    ).rejects.toThrow();
  });

  it('adjustments can be withdrawn by the requester or rejected with a reason', async () => {
    const out = (reason: string) =>
      as(users.inventory).send('post', '/adjustments', {
        warehouseId: main.id,
        reason,
        documentDate: daysAgo(0),
        notes: reason === 'OTHER' ? 'Counted twice' : undefined,
        lines: [{ itemId: cement.id, quantity: '5', direction: 'OUT', unitCost: '1' }],
      });
    const a = ok<StockDocumentDetailDto>(await out('DAMAGE'));
    expect(a.lines[0]?.unitCost).toBeNull(); // a rate is ignored for stock going out

    expect(
      (await as(users.owner).send('post', `/documents/${a.id}/withdraw`, { version: a.version }))
        .status,
    ).toBe(403);
    const withdrawn = ok<StockDocumentDetailDto>(
      await as(users.inventory).send('post', `/documents/${a.id}/withdraw`, { version: a.version }),
      200,
    );
    expect(withdrawn.status).toBe('CANCELLED');
    expect((await approve(withdrawn)).status).toBe(422);

    const b = ok<StockDocumentDetailDto>(await out('OTHER'));
    const noReason = await decide(b, users.owner, { decision: 'REJECT' });
    expect(noReason.status).toBe(422);
    ok(await decide(b, users.owner, { decision: 'REJECT', comment: 'Recount first' }), 200);
    const rejected = await getDoc(b.id);
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.rejectionReason).toBe('Recount first');
    expect(await balance(main.id, cement.id)).toMatchObject({ quantity: '70.000' });
  });

  it('refuses future dates, archiving stocked items and reader writes', async () => {
    const future = await as(users.construction).send('post', '/issues', {
      warehouseId: main.id,
      projectId: projectA,
      documentDate: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10),
      lines: [{ itemId: cement.id, quantity: '1' }],
    });
    expect(future.status).toBe(422);
    expect((await as(users.inventory).send('post', `/items/${cement.id}/archive`)).status).toBe(
      422,
    );
    expect((await as(users.inventory).send('post', `/warehouses/${main.id}/archive`)).status).toBe(
      422,
    );
    const unit = await as(users.inventory).send('put', `/items/${cement.id}`, {
      name: cement.name,
      unit: 'KG',
      version: cement.version,
    });
    expect(unit.status).toBe(422);
    expect(unit.body.error.details[0].field).toBe('unit');
    expect((await as(users.reader).get('/documents')).status).toBe(200);
    expect(
      (
        await as(users.reader).send('post', '/issues', {
          warehouseId: main.id,
          projectId: projectA,
          documentDate: daysAgo(0),
          lines: [{ itemId: cement.id, quantity: '1' }],
        })
      ).status,
    ).toBe(403);
  });

  it('another organization sees none of it and cannot use its ids', async () => {
    const docs = ok<StockDocumentDetailDto[]>(
      await as(users.otherOwner, otherOrgId).get('/documents'),
      200,
    );
    expect(docs).toEqual([]);
    const anyDoc = ok<StockDocumentDetailDto[]>(await as(users.reader).get('/documents'), 200);
    const first = anyDoc[0];
    expect(first).toBeDefined();
    expect((await as(users.otherOwner, otherOrgId).get(`/documents/${first?.id}`)).status).toBe(
      404,
    );
    expect((await as(users.otherOwner, otherOrgId).get(`/items/${cement.id}`)).status).toBe(404);
    expect(
      ok<StockBalanceDto[]>(await as(users.otherOwner, otherOrgId).get('/balances'), 200),
    ).toEqual([]);

    const theirs = await as(users.otherOwner, otherOrgId).send('post', '/transfers', {
      warehouseId: main.id,
      toWarehouseId: siteA.id,
      documentDate: daysAgo(0),
      lines: [{ itemId: cement.id, quantity: '1' }],
    });
    expect(theirs.status).toBe(422);
    expect(await balance(main.id, cement.id)).toMatchObject({ quantity: '70.000' });
  });
});
