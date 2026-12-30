import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApprovalRequestDto,
  ExpenseClaimDetailDto,
  ExpenseClaimDto,
  InventoryItemDto,
  ProjectDto,
  PurchaseOrderDetailDto,
  PurchaseRequestDetailDto,
  VendorBankAccountDto,
  VendorBillDetailDto,
  VendorBillDto,
  VendorDetailDto,
  VendorDto,
  VendorPaymentDetailDto,
  WarehouseDto,
} from '@buildora/shared';
import { withTenant, type TenantTx } from '../../../database/tenant.js';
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
const daysFromToday = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Phase 7.5: payables. Bills against purchase orders (three-way match, posted at once or
 * approved when the rate differs), direct bills, TDS, vendor payments (approval, paid,
 * reversed), expense claims (approval posts, reimbursement), attachments, ledger entries,
 * four-eyes rules, database guards and tenant isolation.
 */
describe.skipIf(!hasTestDatabase)('payables (API)', () => {
  const app = buildDbTestApp();
  const users = {
    owner: '',
    buyer: '',
    store: '',
    accountant: '',
    finance: '',
    employee: '',
    colleague: '',
    other: '',
  };
  let orgId = '';
  let otherOrgId = '';

  const call = (userId: string, org = orgId) => ({
    get: (path: string) =>
      request(app)
        .get(`/api/v1/organization${path}`)
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org),
    send: (
      method: 'post' | 'put' | 'delete',
      path: string,
      body: object = {},
      headers: Record<string, string> = {},
    ) => {
      let req = withCsrf(request(app)[method](`/api/v1/organization${path}`))
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org);
      for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
      return req.send(body);
    },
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
      comment: decision === 'REJECT' ? 'Wrong amount' : undefined,
      version: approval.version,
    });
  };

  /** Journal lines of an entry, keyed by the account's system key (debit − credit). */
  const journal = async (entryId: string | undefined) =>
    db(async (tx) => {
      const lines = await tx.journalEntryLine.findMany({
        where: { entryId: entryId ?? '' },
        select: { debit: true, credit: true, account: { select: { systemKey: true, code: true } } },
      });
      const out: Record<string, string> = {};
      for (const l of lines) {
        const key = l.account.systemKey ?? l.account.code;
        out[key] = l.debit.sub(l.credit).toFixed(2);
      }
      return out;
    });
  const accountId = (systemKey: string) =>
    db(
      async (tx) =>
        (await tx.account.findFirstOrThrow({ where: { systemKey }, select: { id: true } })).id,
    );

  let projectA = '';
  let central: WarehouseDto;
  let cement: InventoryItemDto;
  let supplier: VendorDto;
  let contractor: VendorDto;
  let po: PurchaseOrderDetailDto;

  const getBill = async (id: string, userId = users.owner) =>
    ok<VendorBillDetailDto>(await call(userId).get(`/payables/bills/${id}`));
  const getOrder = async (id: string, userId = users.owner) =>
    ok<PurchaseOrderDetailDto>(await call(userId).get(`/procurement/orders/${id}`));
  const orderLine = () => po.lines[0]?.id ?? '';

  beforeAll(async () => {
    const owner = await createUser('Pallavi Owner');
    const buyer = await createUser('Bimal Buyer');
    const store = await createUser('Sunil Store');
    const accountant = await createUser('Asha Accountant');
    const finance = await createUser('Farhan Finance');
    const employee = await createUser('Esha Engineer');
    const colleague = await createUser('Chetan Colleague');
    const other = await createUser('Other Payables Owner');
    orgId = (await createOrganization(owner.id, 'Payables Builders')).id;
    otherOrgId = (await createOrganization(other.id, 'Other Payables')).id;
    await addMember(orgId, owner.id, buyer.id, ['PROCUREMENT_MANAGER']);
    await addMember(orgId, owner.id, store.id, ['INVENTORY_MANAGER']);
    await addMember(orgId, owner.id, accountant.id, ['ACCOUNTANT']);
    await addMember(orgId, owner.id, finance.id, ['FINANCE_MANAGER']);
    await addMember(orgId, owner.id, employee.id, ['EMPLOYEE']);
    await addMember(orgId, owner.id, colleague.id, ['EMPLOYEE']);
    Object.assign(users, {
      owner: owner.id,
      buyer: buyer.id,
      store: store.id,
      accountant: accountant.id,
      finance: finance.id,
      employee: employee.id,
      colleague: colleague.id,
      other: other.id,
    });
    projectA = ok<ProjectDto>(
      await call(users.owner).send('post', '/projects', {
        name: 'Project Ridge',
        code: 'RIDGE',
        projectType: 'RESIDENTIAL',
      }),
      201,
    ).id;
    central = ok(
      await call(users.store).send('post', '/stock/warehouses', {
        code: 'CENTRAL',
        name: 'Central store',
      }),
      201,
    );
    cement = ok(
      await call(users.store).send('post', '/stock/items', { name: 'Cement', unit: 'BAG' }),
      201,
    );
    supplier = ok<VendorDto>(
      await call(users.buyer).send('post', '/vendors', {
        name: 'Shree Cement Traders',
        isSupplier: true,
      }),
      201,
    );
    contractor = ok<VendorDto>(
      await call(users.buyer).send('post', '/vendors', {
        name: 'Ravi Labour Works',
        isContractor: true,
      }),
      201,
    );

    // Purchase: 100 bags @ 400 + 28% GST for project A; 60 received.
    let pr = ok<PurchaseRequestDetailDto>(
      await call(users.store).send('post', '/procurement/requests', {
        warehouseId: central.id,
        projectId: projectA,
        lines: [{ itemId: cement.id, quantity: '100', estimatedRate: '400' }],
      }),
      201,
    );
    ok(await decide(pr.approval?.id, users.owner));
    pr = ok(await call(users.owner).get(`/procurement/requests/${pr.id}`));
    po = ok<PurchaseOrderDetailDto>(
      await call(users.buyer).send('post', '/procurement/orders', {
        requestId: pr.id,
        vendorId: supplier.id,
        lines: [{ requestLineId: pr.lines[0]?.id, quantity: '100', rate: '400', gstRate: '28' }],
      }),
      201,
    );
    ok(await decide(po.approval?.id, users.owner));
    ok(
      await call(users.store).send('post', `/procurement/orders/${po.id}/receipts`, {
        documentDate: today(),
        lines: [{ orderLineId: po.lines[0]?.id, quantity: '60' }],
      }),
      201,
    );
    po = await getOrder(po.id);
  }, 90_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  let bill1: VendorBillDetailDto;
  let bill2: VendorBillDetailDto;
  let direct: VendorBillDetailDto;

  it('bills received goods at the order rate and posts them at once (with TDS)', async () => {
    expect(po.lines[0]).toMatchObject({ receivedQuantity: '60.000', billedQuantity: '0.000' });
    expect(po.bills).toEqual([]);
    expect((await getOrder(po.id, users.store)).bills).toBeNull(); // no finance.bill.view

    const base = {
      purchaseOrderId: po.id,
      supplierInvoiceNumber: 'SCT/1001',
      invoiceDate: today(),
      dueDate: daysFromToday(30),
      tdsSection: '194Q',
      tdsRate: '0.1',
    };
    // The store keeper may not enter bills.
    expect(
      (
        await call(users.store).send('post', '/payables/bills', {
          ...base,
          lines: [{ orderLineId: orderLine(), quantity: '1', rate: '400', gstRate: '28' }],
        })
      ).status,
    ).toBe(403);
    const tooMany = await call(users.accountant).send('post', '/payables/bills', {
      ...base,
      lines: [{ orderLineId: orderLine(), quantity: '61', rate: '400', gstRate: '28' }],
    });
    expect(tooMany.status).toBe(422);
    expect(fields(tooMany)).toEqual(['lines[0].quantity']);
    const future = await call(users.accountant).send('post', '/payables/bills', {
      ...base,
      invoiceDate: daysFromToday(2),
      dueDate: null,
      lines: [{ orderLineId: orderLine(), quantity: '1', rate: '400', gstRate: '28' }],
    });
    expect(fields(future)).toContain('invoiceDate');
    const noRate = await call(users.accountant).send('post', '/payables/bills', {
      ...base,
      tdsRate: '',
      lines: [{ orderLineId: orderLine(), quantity: '1', rate: '400', gstRate: '28' }],
    });
    expect(fields(noRate)).toContain('tdsRate');

    bill1 = ok<VendorBillDetailDto>(
      await call(users.accountant).send('post', '/payables/bills', {
        ...base,
        lines: [{ orderLineId: orderLine(), quantity: '50', rate: '400', gstRate: '28' }],
      }),
      201,
    );
    expect(bill1).toMatchObject({
      billNumber: 'BILL-00001',
      kind: 'PURCHASE_ORDER',
      status: 'POSTED',
      approvalReason: null,
      approval: null,
      purchaseOrder: { id: po.id },
      project: { id: projectA },
      taxableValue: '20000.00',
      gstAmount: '5600.00',
      total: '25600.00',
      tdsSection: '194Q',
      tdsAmount: '20.00',
      payableAmount: '25580.00',
      paidAmount: '0.00',
      outstandingAmount: '25580.00',
    });
    expect(bill1.journal?.entryNumber).toMatch(/^JV-/);
    expect(await journal(bill1.journal?.id)).toEqual({
      MATERIALS_INVENTORY: '20000.00',
      GST_INPUT: '5600.00',
      VENDOR_PAYABLE: '-25580.00',
      TDS_PAYABLE: '-20.00',
    });
    expect((await getOrder(po.id)).lines[0]?.billedQuantity).toBe('50.000');

    // The same supplier invoice cannot be entered twice.
    const dup = await call(users.accountant).send('post', '/payables/bills', {
      ...base,
      supplierInvoiceNumber: 'sct/1001',
      lines: [{ orderLineId: orderLine(), quantity: '1', rate: '400', gstRate: '28' }],
    });
    expect(fields(dup)).toEqual(['supplierInvoiceNumber']);
  });

  it('a different rate waits for approval by someone else and books the difference', async () => {
    bill2 = ok<VendorBillDetailDto>(
      await call(users.accountant).send('post', '/payables/bills', {
        purchaseOrderId: po.id,
        supplierInvoiceNumber: 'SCT/1002',
        invoiceDate: today(),
        lines: [{ orderLineId: orderLine(), quantity: '10', rate: '410', gstRate: '28' }],
      }),
      201,
    );
    expect(bill2).toMatchObject({
      status: 'PENDING_APPROVAL',
      approvalReason: 'The invoiced rate differs from the order',
      journal: null,
      outstandingAmount: '0.00',
      approval: { status: 'PENDING' },
    });
    expect(bill2.lines[0]).toMatchObject({ rate: '410.0000', orderRate: '400.0000' });
    // Everything received is now on a bill (the waiting one counts).
    const more = await call(users.accountant).send('post', '/payables/bills', {
      purchaseOrderId: po.id,
      supplierInvoiceNumber: 'SCT/1003',
      invoiceDate: today(),
      lines: [{ orderLineId: orderLine(), quantity: '1', rate: '400', gstRate: '28' }],
    });
    expect(more.status).toBe(422);

    expect((await decide(bill2.approval?.id, users.accountant)).status).toBe(403);
    ok(await decide(bill2.approval?.id, users.finance));
    bill2 = await getBill(bill2.id);
    expect(bill2).toMatchObject({ status: 'POSTED', total: '5248.00', payableAmount: '5248.00' });
    expect(await journal(bill2.journal?.id)).toEqual({
      MATERIALS_INVENTORY: '4000.00',
      PURCHASE_PRICE_VARIANCE: '100.00',
      GST_INPUT: '1148.00',
      VENDOR_PAYABLE: '-5248.00',
    });
  });

  it('direct bills go to expense accounts and always need approval', async () => {
    const general = await accountId('GENERAL_EXPENSE');
    const bank = await accountId('BANK');
    const body = {
      vendorId: contractor.id,
      projectId: projectA,
      supplierInvoiceNumber: 'RLW-77',
      invoiceDate: today(),
      tdsSection: '194C',
      tdsRate: '1',
      lines: [
        {
          description: 'Shuttering labour, block A',
          accountId: general,
          amount: '50000',
          gstRate: '18',
        },
        { description: 'Site cleaning', accountId: general, amount: '2500.50', gstRate: '0' },
      ],
    };
    const wrongAccount = await call(users.accountant).send('post', '/payables/bills/direct', {
      ...body,
      lines: [{ description: 'Labour', accountId: bank, amount: '100', gstRate: '18' }],
    });
    expect(fields(wrongAccount)).toEqual(['lines[0].accountId']);

    const first = ok<VendorBillDetailDto>(
      await call(users.accountant).send('post', '/payables/bills/direct', body),
      201,
    );
    expect(first).toMatchObject({
      kind: 'DIRECT',
      status: 'PENDING_APPROVAL',
      approvalReason: 'Bill without a purchase order',
      taxableValue: '52500.50',
      gstAmount: '9000.00',
      total: '61500.50',
      tdsAmount: '525.01',
      payableAmount: '60975.49',
    });
    ok(await decide(first.approval?.id, users.finance, 'REJECT'));
    expect((await getBill(first.id)).status).toBe('REJECTED');

    // A rejected bill frees the supplier's invoice number.
    direct = ok<VendorBillDetailDto>(
      await call(users.accountant).send('post', '/payables/bills/direct', body),
      201,
    );
    ok(await decide(direct.approval?.id, users.finance));
    direct = await getBill(direct.id);
    expect(direct.status).toBe('POSTED');
    expect(await journal(direct.journal?.id)).toEqual({
      GENERAL_EXPENSE: '52500.50',
      GST_INPUT: '9000.00',
      VENDOR_PAYABLE: '-60975.49',
      TDS_PAYABLE: '-525.01',
    });
  });

  let payment: VendorPaymentDetailDto;

  it('prepares a payment once (idempotent), holds the bill, approval by someone else', async () => {
    const bank = await accountId('BANK');
    const body = {
      vendorId: supplier.id,
      mode: 'CHEQUE',
      paidFromAccountId: bank,
      allocations: [{ billId: bill1.id, amount: '25580' }],
    };
    const neft = await call(users.accountant).send(
      'post',
      '/payables/payments',
      { ...body, mode: 'NEFT' },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(fields(neft)).toEqual(['mode']); // no approved bank account yet
    const noKey = await call(users.accountant).send('post', '/payables/payments', body);
    expect(noKey.status).toBe(422);

    const key = randomUUID();
    payment = ok<VendorPaymentDetailDto>(
      await call(users.accountant).send('post', '/payables/payments', body, {
        'Idempotency-Key': key,
      }),
      201,
    );
    expect(payment).toMatchObject({
      paymentNumber: 'VPAY-00001',
      status: 'PENDING_APPROVAL',
      amount: '25580.00',
      bankAccount: null,
      approval: { status: 'PENDING' },
    });
    const retry = await call(users.accountant).send('post', '/payables/payments', body, {
      'Idempotency-Key': key,
    });
    expect(retry.status).toBe(200);
    expect((retry.body.data as VendorPaymentDetailDto).id).toBe(payment.id);
    const changed = await call(users.accountant).send(
      'post',
      '/payables/payments',
      { ...body, allocations: [{ billId: bill1.id, amount: '100' }] },
      { 'Idempotency-Key': key },
    );
    expect(changed.status).toBe(409);

    // The bill is held: nothing left for a second payment; it cannot be cancelled either.
    expect((await getBill(bill1.id)).outstandingAmount).toBe('0.00');
    const twice = await call(users.accountant).send('post', '/payables/payments', body, {
      'Idempotency-Key': randomUUID(),
    });
    expect(fields(twice)).toEqual(['allocations[0].amount']);
    const cancelHeld = await call(users.finance).send(
      'post',
      `/payables/bills/${bill1.id}/cancel`,
      {
        reason: 'Entered twice',
        version: (await getBill(bill1.id)).version,
      },
    );
    expect(cancelHeld.status).toBe(422);

    expect((await decide(payment.approval?.id, users.accountant)).status).toBe(403);
    ok(await decide(payment.approval?.id, users.finance));
    payment = ok(await call(users.owner).get(`/payables/payments/${payment.id}`));
    expect(payment.status).toBe('APPROVED');
  });

  it('marks it paid (posts, pays the bill) and reverses it with four eyes', async () => {
    const noRef = await call(users.accountant).send(
      'post',
      `/payables/payments/${payment.id}/paid`,
      {
        paymentDate: today(),
        version: payment.version,
      },
    );
    expect(fields(noRef)).toEqual(['referenceNumber']);
    payment = ok(
      await call(users.accountant).send('post', `/payables/payments/${payment.id}/paid`, {
        paymentDate: today(),
        referenceNumber: '004512',
        version: payment.version,
      }),
    );
    expect(payment).toMatchObject({
      status: 'PAID',
      paymentDate: today(),
      referenceNumber: '004512',
      paidBy: { name: 'Asha Accountant' },
    });
    expect(await journal(payment.journal?.id)).toEqual({
      VENDOR_PAYABLE: '25580.00',
      BANK: '-25580.00',
    });
    expect(await getBill(bill1.id)).toMatchObject({
      status: 'PAID',
      paidAmount: '25580.00',
      outstandingAmount: '0.00',
      payments: [{ paymentNumber: 'VPAY-00001', status: 'PAID', amount: '25580.00' }],
    });

    const self = await call(users.accountant).send(
      'post',
      `/payables/payments/${payment.id}/reverse`,
      {
        reason: 'Cheque bounced',
        version: payment.version,
      },
    );
    expect(self.status).toBe(403); // no permission (and they marked it paid)
    payment = ok(
      await call(users.finance).send('post', `/payables/payments/${payment.id}/reverse`, {
        reason: 'Cheque bounced',
        version: payment.version,
      }),
    );
    expect(payment).toMatchObject({ status: 'REVERSED', statusReason: 'Cheque bounced' });
    expect(await journal(payment.reversalJournal?.id)).toEqual({
      VENDOR_PAYABLE: '-25580.00',
      BANK: '25580.00',
    });
    expect(await getBill(bill1.id)).toMatchObject({
      status: 'POSTED',
      paidAmount: '0.00',
      outstandingAmount: '25580.00',
    });
  });

  it('bank transfers go only to the approved bank account; partial payments', async () => {
    const added = await call(users.buyer).send('post', `/vendors/${supplier.id}/bank-accounts`, {
      accountHolderName: 'Shree Cement Traders',
      bankName: 'Canara Bank',
      ifsc: 'CNRB0001234',
      accountNumber: '120011223344',
    });
    expect(added.status).toBe(201);
    const pending = ok<VendorDetailDto>(await call(users.owner).get(`/vendors/${supplier.id}`))
      .bankAccounts[0] as VendorBankAccountDto;
    ok(
      await call(users.finance).send(
        'post',
        `/vendors/${supplier.id}/bank-accounts/${pending.id}/decision`,
        { decision: 'APPROVE', version: pending.version },
      ),
    );
    let partial = ok<VendorPaymentDetailDto>(
      await call(users.accountant).send(
        'post',
        '/payables/payments',
        {
          vendorId: supplier.id,
          mode: 'NEFT',
          paidFromAccountId: await accountId('BANK'),
          allocations: [{ billId: bill2.id, amount: '1000' }],
        },
        { 'Idempotency-Key': randomUUID() },
      ),
      201,
    );
    expect(partial.bankAccount).toEqual({
      bankName: 'Canara Bank',
      ifsc: 'CNRB0001234',
      accountLast4: '3344',
    });
    ok(await decide(partial.approval?.id, users.owner));
    partial = ok(await call(users.owner).get(`/payables/payments/${partial.id}`));
    partial = ok(
      await call(users.finance).send('post', `/payables/payments/${partial.id}/paid`, {
        paymentDate: today(),
        referenceNumber: 'UTR123456789',
        version: partial.version,
      }),
    );
    expect(partial.status).toBe('PAID');
    expect(await getBill(bill2.id)).toMatchObject({
      status: 'PARTIALLY_PAID',
      paidAmount: '1000.00',
      outstandingAmount: '4248.00',
    });
    const cancelPaid = await call(users.finance).send(
      'post',
      `/payables/bills/${bill2.id}/cancel`,
      {
        reason: 'Wrong',
        version: (await getBill(bill2.id)).version,
      },
    );
    expect(cancelPaid.status).toBe(422);
  });

  it('cancels a posted, unpaid bill with a reversing entry; its goods can be billed again', async () => {
    const current = await getBill(bill1.id);
    expect(
      (
        await call(users.accountant).send('post', `/payables/bills/${bill1.id}/cancel`, {
          reason: 'Entered against the wrong order',
          version: current.version,
        })
      ).status,
    ).toBe(403); // finance.bill.cancel is for finance managers
    const cancelled = ok<VendorBillDetailDto>(
      await call(users.finance).send('post', `/payables/bills/${bill1.id}/cancel`, {
        reason: 'Entered against the wrong order',
        version: current.version,
      }),
    );
    expect(cancelled).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'Entered against the wrong order',
    });
    expect(await journal(cancelled.cancellationJournal?.id)).toEqual({
      MATERIALS_INVENTORY: '-20000.00',
      GST_INPUT: '-5600.00',
      VENDOR_PAYABLE: '25580.00',
      TDS_PAYABLE: '20.00',
    });
    expect((await getOrder(po.id)).lines[0]?.billedQuantity).toBe('10.000');
    const list = ok<VendorBillDto[]>(
      await call(users.accountant).get('/payables/bills?status=PAYABLE'),
    );
    expect(list.map((b) => b.billNumber).sort()).toEqual(['BILL-00002', 'BILL-00004']);
  });

  let claim: ExpenseClaimDetailDto;

  it('expense claims: own claims only, approval posts the expense, reimbursement pays it', async () => {
    const body = {
      title: 'Site visit, Ridge',
      projectId: projectA,
      lines: [
        { expenseDate: today(), category: 'TRAVEL', description: 'Train fare', amount: '1200' },
        {
          expenseDate: today(),
          category: 'SITE_EXPENSE',
          description: 'Safety tape',
          amount: '800.50',
        },
      ],
    };
    const future = await call(users.employee).send('post', '/payables/claims', {
      ...body,
      lines: [{ ...body.lines[0], expenseDate: daysFromToday(3) }],
    });
    expect(fields(future)).toEqual(['lines[0].expenseDate']);
    claim = ok<ExpenseClaimDetailDto>(
      await call(users.employee).send('post', '/payables/claims', body),
      201,
    );
    expect(claim).toMatchObject({
      claimNumber: 'EXP-00001',
      status: 'PENDING_APPROVAL',
      total: '2000.50',
      claimant: { name: 'Esha Engineer' },
    });
    // A colleague may submit claims but sees only their own.
    expect((await call(users.colleague).get(`/payables/claims/${claim.id}`)).status).toBe(404);
    expect(ok<ExpenseClaimDto[]>(await call(users.colleague).get('/payables/claims'))).toEqual([]);
    expect(
      ok<ExpenseClaimDto[]>(await call(users.accountant).get('/payables/claims')).map((c) => c.id),
    ).toEqual([claim.id]);
    expect(
      ok<ExpenseClaimDto[]>(await call(users.accountant).get('/payables/claims?mine=true')),
    ).toEqual([]);

    expect((await decide(claim.approval?.id, users.employee)).status).toBe(403);
    ok(await decide(claim.approval?.id, users.finance));
    claim = ok(await call(users.employee).get(`/payables/claims/${claim.id}`));
    expect(claim.status).toBe('APPROVED');
    expect(await journal(claim.journal?.id)).toEqual({
      TRAVEL_EXPENSE: '1200.00',
      SITE_EXPENSE: '800.50',
      STAFF_REIMBURSEMENT_PAYABLE: '-2000.50',
    });

    const pay = {
      paidFromAccountId: await accountId('CASH'),
      mode: 'CASH',
      paymentDate: today(),
      version: claim.version,
    };
    expect(
      (await call(users.employee).send('post', `/payables/claims/${claim.id}/reimburse`, pay))
        .status,
    ).toBe(403);
    claim = ok(
      await call(users.accountant).send('post', `/payables/claims/${claim.id}/reimburse`, pay),
    );
    expect(claim).toMatchObject({
      status: 'REIMBURSED',
      reimbursement: { mode: 'CASH', paidBy: { name: 'Asha Accountant' } },
    });
    expect(await journal(claim.reimbursement?.journal?.id)).toEqual({
      STAFF_REIMBURSEMENT_PAYABLE: '2000.50',
      CASH: '-2000.50',
    });
  });

  it('nobody reimburses their own claim; receipts follow the claim', async () => {
    let own = ok<ExpenseClaimDetailDto>(
      await call(users.accountant).send('post', '/payables/claims', {
        title: 'Courier charges',
        lines: [{ expenseDate: today(), category: 'OTHER', description: 'Courier', amount: '300' }],
      }),
      201,
    );
    const upload = (userId: string, category: string, entityId: string) =>
      call(userId).send('post', '/documents/upload-url', {
        category,
        entityId,
        fileName: 'receipt.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1000,
      });
    expect((await upload(users.accountant, 'EXPENSE_RECEIPT', own.id)).status).toBe(201);
    expect((await upload(users.employee, 'EXPENSE_RECEIPT', own.id)).status).toBe(404);
    expect((await upload(users.finance, 'EXPENSE_RECEIPT', own.id)).status).toBe(403); // not the claimant
    expect((await upload(users.accountant, 'VENDOR_BILL_COPY', bill2.id)).status).toBe(201);
    expect((await upload(users.employee, 'VENDOR_BILL_COPY', bill2.id)).status).toBe(404); // cannot see bills

    ok(await decide(own.approval?.id, users.finance));
    own = ok(await call(users.accountant).get(`/payables/claims/${own.id}`));
    expect((await upload(users.accountant, 'EXPENSE_RECEIPT', own.id)).status).toBe(422); // decided
    const self = await call(users.accountant).send('post', `/payables/claims/${own.id}/reimburse`, {
      paidFromAccountId: await accountId('CASH'),
      mode: 'CASH',
      paymentDate: today(),
      version: own.version,
    });
    expect(self.status).toBe(403);
  });

  it('the database refuses edits and deletes; other organizations see nothing', async () => {
    await expect(
      db(
        (tx) =>
          tx.$executeRaw`UPDATE vendor_bills SET total = total + 1 WHERE id = ${bill2.id}::uuid`,
      ),
    ).rejects.toThrow();
    await expect(
      db(
        (tx) =>
          tx.$executeRaw`UPDATE vendor_bills SET status = 'PENDING_APPROVAL' WHERE id = ${bill2.id}::uuid`,
      ),
    ).rejects.toThrow();
    await expect(
      db((tx) => tx.$executeRaw`DELETE FROM vendor_payments WHERE id = ${payment.id}::uuid`),
    ).rejects.toThrow();
    await expect(
      db(
        (tx) =>
          tx.$executeRaw`UPDATE vendor_bill_lines SET quantity = 1 WHERE bill_id = ${bill2.id}::uuid`,
      ),
    ).rejects.toThrow();
    await expect(
      db((tx) => tx.$executeRaw`UPDATE expense_claims SET total = 1 WHERE id = ${claim.id}::uuid`),
    ).rejects.toThrow();

    expect((await call(users.other, otherOrgId).get(`/payables/bills/${bill2.id}`)).status).toBe(
      404,
    );
    expect(
      (await call(users.other, otherOrgId).get(`/payables/payments/${payment.id}`)).status,
    ).toBe(404);
    expect((await call(users.other, otherOrgId).get(`/payables/claims/${claim.id}`)).status).toBe(
      404,
    );
    expect(ok<VendorBillDto[]>(await call(users.other, otherOrgId).get('/payables/bills'))).toEqual(
      [],
    );
    expect((await call(users.owner).get(`/payables/bills/${direct.id}`)).status).toBe(200);
  });
});
