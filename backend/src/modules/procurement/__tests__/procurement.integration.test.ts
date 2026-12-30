import type { IncomingMessage } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApprovalRequestDto,
  InventoryItemDto,
  ProjectDto,
  PurchaseOrderDetailDto,
  PurchaseRequestDetailDto,
  PurchaseRequestDto,
  QuotationDto,
  StockBalanceDto,
  StockDocumentDetailDto,
  VendorDto,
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
import { isPdf } from '../../documents/pdf/pdf-engine.js';

const today = () => new Date().toISOString().slice(0, 10);
const daysFromToday = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const binaryParser = (
  res: request.Response,
  cb: (err: Error | null, body: Buffer) => void,
): void => {
  const stream = res as unknown as IncomingMessage;
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  stream.on('end', () => {
    cb(null, Buffer.concat(chunks));
  });
};

/**
 * Phase 7.4: purchasing. Request → approval → quotations → order (from a quotation or
 * direct) → approval → goods receipts into stock at the order rate. Quantity limits,
 * four-eyes, project scoping, supplier-only vendors, database guards and isolation.
 */
describe.skipIf(!hasTestDatabase)('purchasing (API)', () => {
  const app = buildDbTestApp();
  const users = { owner: '', buyer: '', store: '', siteLead: '', other: '' };
  let orgId = '';
  let otherOrgId = '';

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
  const fields = (res: request.Response) =>
    ((res.body.error?.details ?? []) as { field: string }[]).map((d) => d.field);
  const db = <T>(fn: (tx: TenantTx) => Promise<T>) =>
    withTenant(testPrisma(), { organizationId: orgId, userId: users.owner }, fn);

  let projectA = '';
  let central: WarehouseDto;
  let siteA: WarehouseDto;
  let cement: InventoryItemDto;
  let steel: InventoryItemDto;
  let supplier1: VendorDto;
  let supplier2: VendorDto;
  let contractor: VendorDto;

  const getRequest = async (id: string, userId = users.owner) =>
    ok<PurchaseRequestDetailDto>(await call(userId).get(`/procurement/requests/${id}`));
  const getOrder = async (id: string, userId = users.owner) =>
    ok<PurchaseOrderDetailDto>(await call(userId).get(`/procurement/orders/${id}`));
  const decide = async (
    approvalId: string | undefined,
    userId: string,
    decision: 'APPROVE' | 'REJECT' = 'APPROVE',
  ) => {
    const approval = ok<ApprovalRequestDto>(
      await call(users.owner).get(`/approvals/${approvalId ?? ''}`),
    );
    return call(userId).send('post', `/approvals/${approval.id}/decision`, {
      decision,
      comment: decision === 'REJECT' ? 'Not needed now' : undefined,
      version: approval.version,
    });
  };
  const siteRequest = async (lines: object[], userId = users.store) =>
    ok<PurchaseRequestDetailDto>(
      await call(userId).send('post', '/procurement/requests', {
        warehouseId: siteA.id,
        neededBy: daysFromToday(7),
        lines,
      }),
      201,
    );
  const line = (r: PurchaseRequestDetailDto, item: InventoryItemDto) =>
    r.lines.find((l) => l.item.id === item.id)?.id ?? '';
  const balanceAt = async (warehouseId: string, item: InventoryItemDto) =>
    ok<StockBalanceDto[]>(
      await call(users.owner).get(`/stock/balances?warehouseId=${warehouseId}&includeEmpty=true`),
    ).find((b) => b.item.id === item.id);

  beforeAll(async () => {
    const owner = await createUser('Pooja Owner');
    const buyer = await createUser('Bharat Buyer');
    const store = await createUser('Sara Store');
    const siteLead = await createUser('Lalit Site');
    const other = await createUser('Other Purchasing Owner');
    orgId = (await createOrganization(owner.id, 'Purchase Builders')).id;
    otherOrgId = (await createOrganization(other.id, 'Other Purchasing')).id;
    await addMember(orgId, owner.id, buyer.id, ['PROCUREMENT_MANAGER']);
    await addMember(orgId, owner.id, store.id, ['INVENTORY_MANAGER']);
    const siteLeadMember = await addMember(orgId, owner.id, siteLead.id, []);
    Object.assign(users, {
      owner: owner.id,
      buyer: buyer.id,
      store: store.id,
      siteLead: siteLead.id,
      other: other.id,
    });
    projectA = ok<ProjectDto>(
      await call(users.owner).send('post', '/projects', {
        name: 'Project Hill',
        code: 'HILL',
        projectType: 'RESIDENTIAL',
      }),
      201,
    ).id;
    // The site lead is a Project Manager for project A only.
    await db(async (tx) => {
      const pm = await tx.role.findFirstOrThrow({
        where: { systemKey: 'PROJECT_MANAGER' },
        select: { id: true },
      });
      await tx.memberRole.create({
        data: {
          id: uuidv7(),
          organizationId: orgId,
          memberId: siteLeadMember,
          roleId: pm.id,
          projectId: projectA,
        },
      });
    });
    central = ok(
      await call(users.store).send('post', '/stock/warehouses', {
        code: 'CENTRAL',
        name: 'Central store',
      }),
      201,
    );
    siteA = ok(
      await call(users.store).send('post', '/stock/warehouses', {
        code: 'HILL-SITE',
        name: 'Hill site store',
        projectId: projectA,
      }),
      201,
    );
    cement = ok(
      await call(users.store).send('post', '/stock/items', { name: 'Cement', unit: 'BAG' }),
      201,
    );
    steel = ok(
      await call(users.store).send('post', '/stock/items', { name: 'TMT steel', unit: 'TONNE' }),
      201,
    );
    const vendor = async (name: string, kind: object) =>
      ok<VendorDto>(await call(users.buyer).send('post', '/vendors', { name, ...kind }), 201);
    supplier1 = await vendor('Shree Cement Traders', { isSupplier: true });
    supplier2 = await vendor('Metro Building Supplies', { isSupplier: true });
    contractor = await vendor('Ravi Labour Works', { isContractor: true });
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  // Shared through the flow below (tests run in order).
  let pr: PurchaseRequestDetailDto;
  let q1: QuotationDto;
  let q2: QuotationDto;
  let po1: PurchaseOrderDetailDto;
  let po2: PurchaseOrderDetailDto;

  it('raises a request for a site store; its project approves it, never the requester', async () => {
    const dup = await call(users.store).send('post', '/procurement/requests', {
      warehouseId: siteA.id,
      lines: [
        { itemId: cement.id, quantity: '1' },
        { itemId: cement.id, quantity: '2' },
      ],
    });
    expect(dup.status).toBe(422);
    const otherProject = ok<ProjectDto>(
      await call(users.owner).send('post', '/projects', {
        name: 'Project Dale',
        code: 'DALE',
        projectType: 'RESIDENTIAL',
      }),
      201,
    );
    const wrongProject = await call(users.store).send('post', '/procurement/requests', {
      warehouseId: siteA.id,
      projectId: otherProject.id,
      lines: [{ itemId: cement.id, quantity: '1' }],
    });
    expect(wrongProject.status).toBe(422);
    expect(fields(wrongProject)).toContain('projectId');

    pr = await siteRequest([
      { itemId: cement.id, quantity: '100', estimatedRate: '400' },
      { itemId: steel.id, quantity: '2', estimatedRate: '60000' },
    ]);
    expect(pr).toMatchObject({
      requestNumber: 'PR-00001',
      status: 'PENDING_APPROVAL',
      project: { id: projectA },
      estimatedAmount: '160000.00',
      approval: { status: 'PENDING' },
    });
    // Quotations wait for approval.
    const early = await call(users.buyer).send(
      'post',
      `/procurement/requests/${pr.id}/quotations`,
      {
        vendorId: supplier1.id,
        quotationDate: today(),
        lines: [{ requestLineId: line(pr, cement), rate: '410', gstRate: '28' }],
      },
    );
    expect(early.status).toBe(422);

    expect((await decide(pr.approval?.id, users.store)).status).toBe(403); // the requester
    ok(await decide(pr.approval?.id, users.siteLead));
    pr = await getRequest(pr.id);
    expect(pr.status).toBe('APPROVED');
    expect(pr.approval?.status).toBe('APPROVED');
  });

  it('records quotations from suppliers only and compares them per item', async () => {
    const path = `/procurement/requests/${pr.id}/quotations`;
    const notSupplier = await call(users.buyer).send('post', path, {
      vendorId: contractor.id,
      quotationDate: today(),
      lines: [{ requestLineId: line(pr, cement), rate: '400', gstRate: '28' }],
    });
    expect(notSupplier.status).toBe(422);
    expect(fields(notSupplier)).toContain('vendorId');
    const future = await call(users.buyer).send('post', path, {
      vendorId: supplier1.id,
      quotationDate: daysFromToday(2),
      lines: [{ requestLineId: line(pr, cement), rate: '400', gstRate: '28' }],
    });
    expect(fields(future)).toContain('quotationDate');
    const badGst = await call(users.buyer).send('post', path, {
      vendorId: supplier1.id,
      quotationDate: today(),
      lines: [{ requestLineId: line(pr, cement), rate: '400', gstRate: '15' }],
    });
    expect(badGst.status).toBe(422);
    expect(
      (
        await call(users.store).send('post', path, {
          vendorId: supplier1.id,
          quotationDate: today(),
          lines: [{ requestLineId: line(pr, cement), rate: '400', gstRate: '28' }],
        })
      ).status,
    ).toBe(403);

    q1 = ok(
      await call(users.buyer).send('post', path, {
        vendorId: supplier1.id,
        vendorReference: 'SCT/77',
        quotationDate: today(),
        validUntil: daysFromToday(15),
        deliveryDays: 3,
        lines: [
          { requestLineId: line(pr, cement), rate: '410', gstRate: '28' },
          { requestLineId: line(pr, steel), rate: '58000', gstRate: '18' },
        ],
      }),
      201,
    );
    expect(q1).toMatchObject({
      quotationNumber: 'QT-00001',
      status: 'ACTIVE',
      taxableValue: '157000.00',
      gstAmount: '32360.00',
      total: '189360.00',
    });
    q2 = ok(
      await call(users.buyer).send('post', path, {
        vendorId: supplier2.id,
        quotationDate: today(),
        lines: [{ requestLineId: line(pr, cement), rate: '395', gstRate: '28' }],
      }),
      201,
    );
    const list = ok<QuotationDto[]>(await call(users.buyer).get(path));
    expect(list.map((q) => q.quotationNumber).sort()).toEqual(['QT-00001', 'QT-00002']);
    expect(list.find((q) => q.id === q2.id)?.lines).toEqual([
      expect.objectContaining({ quantity: '100.000', rate: '395.0000', total: '50560.00' }),
    ]);
  });

  it('orders from a quotation within the requested quantities', async () => {
    const order = (body: object, userId = users.buyer) =>
      call(userId).send('post', '/procurement/orders', { requestId: pr.id, ...body });
    const notQuoted = await order({
      quotationId: q2.id,
      vendorId: supplier2.id,
      lines: [{ requestLineId: line(pr, steel), quantity: '1', rate: '58000', gstRate: '18' }],
    });
    expect(notQuoted.status).toBe(422);
    const wrongVendor = await order({
      quotationId: q1.id,
      vendorId: supplier2.id,
      lines: [{ requestLineId: line(pr, cement), quantity: '1', rate: '410', gstRate: '28' }],
    });
    expect(fields(wrongVendor)).toContain('vendorId');
    expect(
      (
        await order(
          {
            vendorId: supplier1.id,
            lines: [{ requestLineId: line(pr, cement), quantity: '1', rate: '1', gstRate: '0' }],
          },
          users.store,
        )
      ).status,
    ).toBe(403);

    po1 = ok(
      await order({
        quotationId: q2.id,
        vendorId: supplier2.id,
        expectedDate: daysFromToday(3),
        paymentTerms: '30 days',
        lines: [{ requestLineId: line(pr, cement), quantity: '60', rate: '395', gstRate: '28' }],
      }),
      201,
    );
    expect(po1).toMatchObject({
      poNumber: 'PO-00001',
      status: 'PENDING_APPROVAL',
      quotation: { id: q2.id },
      warehouse: { id: siteA.id },
      project: { id: projectA },
      taxableValue: '23700.00',
      gstAmount: '6636.00',
      total: '30336.00',
      approval: { status: 'PENDING' },
    });

    const tooMuch = await order({
      quotationId: q1.id,
      vendorId: supplier1.id,
      lines: [{ requestLineId: line(pr, cement), quantity: '41', rate: '410', gstRate: '28' }],
    });
    expect(tooMuch.status).toBe(422);
    expect(JSON.stringify(tooMuch.body)).toContain('At most 40');
    po2 = ok(
      await order({
        quotationId: q1.id,
        vendorId: supplier1.id,
        lines: [
          { requestLineId: line(pr, cement), quantity: '40', rate: '410', gstRate: '28' },
          { requestLineId: line(pr, steel), quantity: '2', rate: '58000', gstRate: '18' },
        ],
      }),
      201,
    );
    expect(po2.poNumber).toBe('PO-00002');

    const quotes = ok<QuotationDto[]>(
      await call(users.buyer).get(`/procurement/requests/${pr.id}/quotations`),
    );
    expect(quotes.every((q) => q.status === 'ORDERED')).toBe(true);
    const cancelOrdered = await call(users.buyer).send(
      'post',
      `/procurement/quotations/${q2.id}/cancel`,
      { version: quotes.find((q) => q.id === q2.id)?.version },
    );
    expect(cancelOrdered.status).toBe(422);

    pr = await getRequest(pr.id);
    expect(pr.lines.map((l) => l.orderedQuantity)).toEqual(['100.000', '2.000']);
    expect(pr.orders.map((o) => o.poNumber).sort()).toEqual(['PO-00001', 'PO-00002']);
    const full = await order({
      vendorId: supplier1.id,
      lines: [{ requestLineId: line(pr, cement), quantity: '1', rate: '400', gstRate: '28' }],
    });
    expect(JSON.stringify(full.body)).toContain('Already fully ordered');
  });

  it('approves, prints and sends an order; nothing is received before approval', async () => {
    expect((await decide(po1.approval?.id, users.buyer)).status).toBe(403); // its author
    const pendingPdf = await call(users.buyer).get(
      `/procurement/orders/${po1.id}/purchase-order.pdf`,
    );
    expect(pendingPdf.status).toBe(422);
    const early = await call(users.store).send('post', `/procurement/orders/${po1.id}/receipts`, {
      documentDate: today(),
      lines: [{ orderLineId: po1.lines[0]?.id, quantity: '1' }],
    });
    expect(early.status).toBe(422);

    ok(await decide(po1.approval?.id, users.siteLead));
    po1 = await getOrder(po1.id);
    expect(po1.status).toBe('APPROVED');

    const pdf = await call(users.buyer)
      .get(`/procurement/orders/${po1.id}/purchase-order.pdf`)
      .buffer(true)
      .parse(binaryParser);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(isPdf(pdf.body as Buffer)).toBe(true);

    po1 = ok(
      await call(users.buyer).send('post', `/procurement/orders/${po1.id}/issue`, {
        version: po1.version,
      }),
    );
    expect(po1.issuedAt).not.toBeNull();
    const again = await call(users.buyer).send('post', `/procurement/orders/${po1.id}/issue`, {
      version: po1.version,
    });
    expect(again.status).toBe(422);
  });

  it('receives goods into the order’s store at the order rate; rejected goods are recorded only', async () => {
    const path = `/procurement/orders/${po1.id}/receipts`;
    const cementLine = po1.lines[0]?.id ?? '';
    expect(
      (
        await call(users.siteLead).send('post', path, {
          documentDate: today(),
          lines: [{ orderLineId: cementLine, quantity: '1' }],
        })
      ).status,
    ).toBe(403); // approving orders is not receiving goods
    const future = await call(users.store).send('post', path, {
      documentDate: daysFromToday(1),
      lines: [{ orderLineId: cementLine, quantity: '1' }],
    });
    expect(fields(future)).toContain('documentDate');

    po1 = ok(
      await call(users.store).send('post', path, {
        documentDate: today(),
        deliveryNote: 'CH-1001',
        lines: [{ orderLineId: cementLine, quantity: '50', rejectedQuantity: '5' }],
      }),
      201,
    );
    expect(po1.status).toBe('PARTIALLY_RECEIVED');
    expect(po1.lines[0]).toMatchObject({ receivedQuantity: '50.000', rejectedQuantity: '5.000' });
    expect(po1.receipts).toHaveLength(1);
    expect(po1.receipts[0]).toMatchObject({ deliveryNote: 'CH-1001', totalValue: '19750.00' });
    expect(await balanceAt(siteA.id, cement)).toMatchObject({
      quantity: '50.000',
      value: '19750.00',
    });

    const grn = ok<StockDocumentDetailDto>(
      await call(users.store).get(`/stock/documents/${po1.receipts[0]?.id ?? ''}`),
    );
    expect(grn).toMatchObject({
      type: 'RECEIPT',
      status: 'POSTED',
      purchaseOrder: { id: po1.id, poNumber: 'PO-00001', vendor: { id: supplier2.id } },
      deliveryNote: 'CH-1001',
      totalValue: '19750.00',
    });
    expect(grn.lines[0]).toMatchObject({ quantity: '50.000', rejectedQuantity: '5.000' });

    const over = await call(users.store).send('post', path, {
      documentDate: today(),
      lines: [{ orderLineId: cementLine, quantity: '11' }],
    });
    expect(over.status).toBe(422);
    expect(JSON.stringify(over.body)).toContain('At most 10');

    // A second delivery the store turned away entirely.
    po1 = ok(
      await call(users.store).send('post', path, {
        documentDate: today(),
        lines: [{ orderLineId: cementLine, quantity: '0', rejectedQuantity: '2' }],
      }),
      201,
    );
    expect(po1.status).toBe('PARTIALLY_RECEIVED');
    expect(po1.lines[0]).toMatchObject({ receivedQuantity: '50.000', rejectedQuantity: '7.000' });
    expect((await balanceAt(siteA.id, cement))?.quantity).toBe('50.000');
  });

  it('closes a partly received order; the rest can be ordered again', async () => {
    expect(
      (
        await call(users.buyer).send('post', `/procurement/orders/${po1.id}/cancel`, {
          reason: 'Changed supplier',
          version: po1.version,
        })
      ).status,
    ).toBe(422); // goods arrived: close, not cancel
    po1 = ok(
      await call(users.buyer).send('post', `/procurement/orders/${po1.id}/close`, {
        reason: 'Supplier out of stock',
        version: po1.version,
      }),
    );
    expect(po1).toMatchObject({ status: 'CLOSED', closedReason: 'Supplier out of stock' });
    pr = await getRequest(pr.id);
    // 50 received on the closed order + 40 on the open one.
    expect(pr.lines.find((l) => l.item.id === cement.id)).toMatchObject({
      orderedQuantity: '90.000',
      receivedQuantity: '50.000',
    });
  });

  it('withdraws and cancels orders, then closes the request', async () => {
    const po3 = ok<PurchaseOrderDetailDto>(
      await call(users.buyer).send('post', '/procurement/orders', {
        requestId: pr.id,
        vendorId: supplier1.id,
        lines: [{ requestLineId: line(pr, cement), quantity: '10', rate: '400', gstRate: '28' }],
      }),
      201,
    );
    expect(po3.quotation).toBeNull();
    expect(
      (
        await call(users.owner).send('post', `/procurement/orders/${po3.id}/withdraw`, {
          version: po3.version,
        })
      ).status,
    ).toBe(403); // only its author
    const withdrawn = ok<PurchaseOrderDetailDto>(
      await call(users.buyer).send('post', `/procurement/orders/${po3.id}/withdraw`, {
        version: po3.version,
      }),
    );
    expect(withdrawn.status).toBe('CANCELLED');
    expect(withdrawn.approval?.status).toBe('CANCELLED');

    ok(await decide(po2.approval?.id, users.owner));
    po2 = await getOrder(po2.id);
    po2 = ok(
      await call(users.buyer).send('post', `/procurement/orders/${po2.id}/cancel`, {
        reason: 'Rates revised',
        version: po2.version,
      }),
    );
    expect(po2.status).toBe('CANCELLED');
    pr = await getRequest(pr.id);
    expect(pr.lines.map((l) => l.orderedQuantity)).toEqual(['50.000', '0.000']);

    const closed = ok<PurchaseRequestDetailDto>(
      await call(users.siteLead).send('post', `/procurement/requests/${pr.id}/close`, {
        reason: 'Bought enough',
        version: pr.version,
      }),
    );
    expect(closed.status).toBe('CLOSED');
    const late = await call(users.buyer).send('post', '/procurement/orders', {
      requestId: pr.id,
      vendorId: supplier1.id,
      lines: [{ requestLineId: line(pr, steel), quantity: '1', rate: '58000', gstRate: '18' }],
    });
    expect(late.status).toBe(422);
  });

  it('lets the requester withdraw; a rejected request stays rejected', async () => {
    const mine = await siteRequest([{ itemId: steel.id, quantity: '1' }]);
    expect(
      (
        await call(users.buyer).send('post', `/procurement/requests/${mine.id}/withdraw`, {
          version: mine.version,
        })
      ).status,
    ).toBe(403);
    const withdrawn = ok<PurchaseRequestDetailDto>(
      await call(users.store).send('post', `/procurement/requests/${mine.id}/withdraw`, {
        version: mine.version,
      }),
    );
    expect(withdrawn).toMatchObject({ status: 'CANCELLED', approval: { status: 'CANCELLED' } });

    const second = await siteRequest([{ itemId: steel.id, quantity: '1' }]);
    ok(await decide(second.approval?.id, users.siteLead, 'REJECT'));
    expect(await getRequest(second.id)).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Not needed now',
    });
  });

  it('shows requests by project: a project lead sees only their project', async () => {
    const general = ok<PurchaseRequestDetailDto>(
      await call(users.store).send('post', '/procurement/requests', {
        warehouseId: central.id,
        lines: [{ itemId: cement.id, quantity: '5' }],
      }),
      201,
    );
    expect(general.project).toBeNull();
    expect((await call(users.siteLead).get(`/procurement/requests/${general.id}`)).status).toBe(
      404,
    );
    const seen = ok<PurchaseRequestDto[]>(await call(users.siteLead).get('/procurement/requests'));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((r) => r.project?.id === projectA)).toBe(true);
    // Org-level requests need an org-wide approver.
    expect((await decide(general.approval?.id, users.siteLead)).status).toBe(404); // not theirs to see
    ok(await decide(general.approval?.id, users.owner));
  });

  it('keeps organizations apart', async () => {
    expect((await call(users.other, otherOrgId).get(`/procurement/requests/${pr.id}`)).status).toBe(
      404,
    );
    expect((await call(users.other, otherOrgId).get(`/procurement/orders/${po1.id}`)).status).toBe(
      404,
    );
    expect(
      ok<PurchaseRequestDto[]>(await call(users.other, otherOrgId).get('/procurement/requests')),
    ).toEqual([]);
    const foreign = await call(users.other, otherOrgId).send('post', '/procurement/orders', {
      requestId: pr.id,
      vendorId: supplier1.id,
      lines: [{ requestLineId: line(pr, cement), quantity: '1', rate: '1', gstRate: '0' }],
    });
    expect(foreign.status).toBeGreaterThanOrEqual(400);
    expect(foreign.status).not.toBe(500);
  });

  it('the database refuses edits to lines, illegal status changes and deletes', async () => {
    await expect(
      db((tx) =>
        tx.purchaseOrderLine.updateMany({
          where: { orderId: po1.id },
          data: { rate: '1' },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      db((tx) =>
        tx.purchaseOrder.updateMany({ where: { id: po1.id }, data: { status: 'APPROVED' } }),
      ),
    ).rejects.toThrow();
    await expect(
      db((tx) => tx.purchaseOrder.updateMany({ where: { id: po2.id }, data: { total: '1' } })),
    ).rejects.toThrow();
    await expect(
      db((tx) => tx.purchaseRequest.deleteMany({ where: { id: pr.id } })),
    ).rejects.toThrow();
    await expect(
      db((tx) =>
        tx.stockDocument.updateMany({
          where: { purchaseOrderId: po1.id },
          data: { deliveryNote: 'changed' },
        }),
      ),
    ).rejects.toThrow();
  });
});
