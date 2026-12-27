import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CustomerDetailDto,
  CustomerDto,
  DuplicateCustomerMatchDto,
  LeadStatus,
  ProjectDto,
  RoleDto,
} from '@buildora/shared';
import { withTenant } from '../../../database/tenant.js';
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

/** Phase 6.2: customers — codes, search, duplicates, editing, archiving, isolation, linked leads. */
describe.skipIf(!hasTestDatabase)('customers (API)', () => {
  const app = buildDbTestApp();
  const users = {
    owner: '',
    sales: '',
    manager: '',
    finance: '',
    reader: '',
    hr: '',
    limited: '',
    otherOwner: '',
  };
  const members = { owner: '', sales: '' };
  let orgId = '';
  let otherOrgId = '';

  const as = (userId: string, org = orgId) => ({
    get: (path: string) =>
      request(app)
        .get(`/api/v1/organization${path}`)
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org),
    send: (method: 'post' | 'put', path: string, body: object = {}) =>
      withCsrf(request(app)[method](`/api/v1/organization${path}`))
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org)
        .send(body),
  });

  async function createCustomer(
    input: Record<string, unknown>,
    userId = users.owner,
    org = orgId,
  ): Promise<CustomerDto> {
    const res = await as(userId, org).send('post', '/customers', input);
    expect(res.status).toBe(201);
    return res.body.data as CustomerDto;
  }

  /** Editable fields of a customer, as PUT expects them (full replacement). */
  const editable = (c: CustomerDto) => ({
    fullName: c.fullName,
    phone: c.phone,
    alternatePhone: c.alternatePhone,
    email: c.email,
    dateOfBirth: c.dateOfBirth,
    occupation: c.occupation,
    addressLine: c.addressLine,
    city: c.city,
    state: c.state,
    pincode: c.pincode,
    notes: c.notes,
  });

  const listIds = async (query: string, userId = users.owner, org = orgId) => {
    const res = await as(userId, org).get(`/customers?pageSize=100&${query}`);
    expect(res.status).toBe(200);
    return (res.body.data as CustomerDto[]).map((c) => c.id);
  };

  const auditFor = (entityId: string) =>
    withTenant(testPrisma(), { organizationId: orgId, userId: users.owner }, (tx) =>
      tx.auditLog.findMany({
        where: { organizationId: orgId, entityId },
        select: { action: true, before: true, after: true, actorMemberId: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );

  let ravi: CustomerDto;
  let anita: CustomerDto;

  beforeAll(async () => {
    const owner = await createUser('Pooja Owner');
    const sales = await createUser('Sahil Sales');
    const manager = await createUser('Manav Manager');
    const finance = await createUser('Farah Finance');
    const reader = await createUser('Rina Reader');
    const hr = await createUser('Harsh HR');
    const limited = await createUser('Lata Limited');
    const otherOwner = await createUser('Other Owner');
    orgId = (await createOrganization(owner.id, 'Customer Builders')).id;
    otherOrgId = (await createOrganization(otherOwner.id, 'Other Customers')).id;
    members.sales = await addMember(orgId, owner.id, sales.id, ['SALES_EXECUTIVE']);
    await addMember(orgId, owner.id, manager.id, ['SALES_MANAGER']);
    await addMember(orgId, owner.id, finance.id, ['FINANCE_MANAGER']);
    await addMember(orgId, owner.id, reader.id, ['READ_ONLY']);
    await addMember(orgId, owner.id, hr.id, ['HR_MANAGER']);
    const limitedMember = await addMember(orgId, owner.id, limited.id, []);
    members.owner = await withTenant(
      testPrisma(),
      { organizationId: orgId, userId: owner.id },
      async (tx) =>
        (
          await tx.organizationMember.findFirstOrThrow({
            where: { organizationId: orgId, userId: owner.id },
            select: { id: true },
          })
        ).id,
    );
    Object.assign(users, {
      owner: owner.id,
      sales: sales.id,
      manager: manager.id,
      finance: finance.id,
      reader: reader.id,
      hr: hr.id,
      limited: limited.id,
      otherOwner: otherOwner.id,
    });

    // A custom role that may read customers but has no project or CRM access at all.
    const role = await as(users.owner).send('post', '/roles', {
      name: 'Customer reader only',
      permissions: ['customer.view'],
    });
    expect(role.status).toBe(201);
    const assign = await as(users.owner).send('put', `/members/${limitedMember}/roles`, {
      roleIds: [(role.body.data as RoleDto).id],
    });
    expect(assign.status).toBe(204);
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('creating', () => {
    it('creates a customer with the next gapless code; server-owned fields are ignored', async () => {
      const res = await as(users.sales).send('post', '/customers', {
        fullName: '  Ravi Kumar ',
        phone: '98123 45678',
        email: 'Ravi.K@Example.com',
        dateOfBirth: '1990-05-17',
        city: 'Ahmedabad',
        pincode: '380015',
        // Mass assignment attempts: never taken from the client.
        customerCode: 'HACK-1',
        organizationId: otherOrgId,
        version: 7,
        archivedAt: '2026-01-01T00:00:00.000Z',
      });
      expect(res.status).toBe(201);
      ravi = res.body.data as CustomerDto;
      expect(ravi).toMatchObject({
        customerCode: 'CUS-00001',
        fullName: 'Ravi Kumar',
        phone: '98123 45678',
        email: 'Ravi.K@Example.com',
        dateOfBirth: '1990-05-17',
        city: 'Ahmedabad',
        pincode: '380015',
        kycStatus: null,
        archivedAt: null,
        version: 1,
        createdBy: { id: members.sales, name: 'Sahil Sales' },
      });
      expect((await as(users.otherOwner, otherOrgId).get(`/customers/${ravi.id}`)).status).toBe(
        404,
      );

      const audit = await auditFor(ravi.id);
      expect(audit).toEqual([
        expect.objectContaining({
          action: 'customer.created',
          actorMemberId: members.sales,
          // Contact details are recorded only as "set", never by value.
          after: expect.objectContaining({ customerCode: 'CUS-00001', phone: '(new value)' }),
        }),
      ]);
    });

    it('numbers customers consecutively', async () => {
      anita = await createCustomer({
        fullName: 'Anita Desai',
        phone: '+91 99887 76655',
        email: 'anita@desai.in',
      });
      expect(anita.customerCode).toBe('CUS-00002');
    });

    it('validates input (422) without consuming a code', async () => {
      const bad = [
        { fullName: 'X', phone: '98123 45678' },
        { fullName: 'No Phone' },
        { fullName: 'Bad Phone', phone: '12' },
        { fullName: 'Future Born', phone: '98123 45670', dateOfBirth: '2999-01-01' },
        { fullName: 'Bad Date', phone: '98123 45670', dateOfBirth: '1990-02-31' },
        { fullName: 'Bad Pin', phone: '98123 45670', pincode: '12' },
        { fullName: 'Bad Email', phone: '98123 45670', email: 'not-an-email' },
      ];
      for (const body of bad) {
        const res = await as(users.owner).send('post', '/customers', body);
        expect(res.status, JSON.stringify(body)).toBe(422);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      }
      const next = await createCustomer({ fullName: 'Mohan Rao', phone: '080 2345 6789' });
      expect(next.customerCode).toBe('CUS-00003');
    });

    it('needs organization-wide customer.create', async () => {
      for (const userId of [users.reader, users.finance, users.hr, users.limited]) {
        const res = await as(userId).send('post', '/customers', {
          fullName: 'Not Allowed',
          phone: '98123 00000',
        });
        expect(res.status).toBe(403);
      }
      expect(
        (
          await as(users.manager).send('post', '/customers', {
            fullName: 'Manager Made',
            phone: '98123 11111',
          })
        ).status,
      ).toBe(201);
    });
  });

  describe('reading and searching', () => {
    it('returns the profile with no KYC and no leads yet', async () => {
      const res = await as(users.reader).get(`/customers/${anita.id}`);
      expect(res.status).toBe(200);
      const detail = res.body.data as CustomerDetailDto;
      expect(detail).toMatchObject({ id: anita.id, customerCode: 'CUS-00002', kyc: null });
      expect(detail.leads).toEqual([]);
    });

    it('roles without customer.view are refused (403), unknown ids are 404', async () => {
      expect((await as(users.hr).get('/customers')).status).toBe(403);
      expect((await as(users.hr).get(`/customers/${ravi.id}`)).status).toBe(403);
      expect((await as(users.hr).get(`/customers/duplicates?phone=9812345678`)).status).toBe(403);
      expect((await as(users.owner).get(`/customers/${uuidv7()}`)).status).toBe(404);
      expect((await as(users.owner).get('/customers/not-a-uuid')).status).toBe(422);
    });

    it('lists newest first and pages with a cursor', async () => {
      const all = await listIds('');
      expect(all.length).toBeGreaterThanOrEqual(4);
      expect(all.indexOf(anita.id)).toBeLessThan(all.indexOf(ravi.id));

      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const res = await as(users.owner).get(
          `/customers?pageSize=2${cursor ? `&cursor=${cursor}` : ''}`,
        );
        expect(res.status).toBe(200);
        expect(res.body.data.length).toBeLessThanOrEqual(2);
        seen.push(...(res.body.data as CustomerDto[]).map((c) => c.id));
        cursor = res.body.meta.hasMore ? (res.body.meta.nextCursor as string) : null;
      } while (cursor);
      expect(seen).toEqual(all);
    });

    it.each([
      ['name, any case', 'q=rAvI%20kum', 'ravi'],
      ['customer code', 'q=CUS-00002', 'anita'],
      ['code digits', 'q=00002', 'anita'],
      ['email part', 'q=DESAI.IN', 'anita'],
      ['complete phone, other format', 'q=%2B91-98123-45678', 'ravi'],
      ['complete phone, plain digits', 'q=9812345678', 'ravi'],
      ['partial phone', 'q=12345', 'ravi'],
      ['partial phone with +91', 'q=%2B91%2099887', 'anita'],
    ])('searches by %s', async (_label, query, who) => {
      const expected = who === 'ravi' ? ravi.id : anita.id;
      expect(await listIds(query)).toEqual([expected]);
    });

    it('finds a landline typed differently and returns nothing for unknown text', async () => {
      const ids = await listIds('q=(080)%202345-6789');
      expect(ids).toHaveLength(1);
      expect(await listIds('q=nobody-has-this-name')).toEqual([]);
    });

    it('filters by KYC status (customers without KYC match no status)', async () => {
      const kyc = await as(users.sales).send('put', `/customers/${anita.id}/kyc`, {
        aadhaar: '2345 6789 0123',
      });
      expect(kyc.status).toBe(200);
      expect(await listIds('kycStatus=PENDING')).toEqual([anita.id]);
      expect(await listIds('kycStatus=VERIFIED')).toEqual([]);
      expect(await listIds('kycStatus=PENDING,REJECTED')).toEqual([anita.id]);
      expect((await as(users.owner).get('/customers?kycStatus=MAYBE')).status).toBe(422);
      const listed = (await as(users.owner).get(`/customers?q=CUS-00002`)).body
        .data as CustomerDto[];
      expect(listed[0]?.kycStatus).toBe('PENDING');
    });
  });

  describe('duplicates', () => {
    const dup = async (query: string, userId = users.owner, org = orgId) => {
      const res = await as(userId, org).get(`/customers/duplicates?${query}`);
      expect(res.status).toBe(200);
      return res.body.data as DuplicateCustomerMatchDto[];
    };

    it('matches the normalised phone and the email, and says which matched', async () => {
      expect(await dup('phone=%2B91%209812345678')).toEqual([
        { id: ravi.id, customerCode: 'CUS-00001', fullName: 'Ravi Kumar', matchedOn: ['phone'] },
      ]);
      expect(await dup('email=%20RAVI.k@example.COM%20')).toEqual([
        expect.objectContaining({ id: ravi.id, matchedOn: ['email'] }),
      ]);
      expect(await dup('phone=098123-45678&email=ravi.k@example.com')).toEqual([
        expect.objectContaining({ id: ravi.id, matchedOn: ['phone', 'email'] }),
      ]);
    });

    it('leaves out the customer being edited, and unusable input matches nothing', async () => {
      expect(await dup(`phone=9812345678&excludeCustomerId=${ravi.id}`)).toEqual([]);
      expect(await dup('phone=12')).toEqual([]);
      expect((await as(users.owner).get('/customers/duplicates')).status).toBe(422);
    });

    it("never matches another organization's customers", async () => {
      const theirs = await createCustomer(
        { fullName: 'Ravi Elsewhere', phone: '9812345678' },
        users.otherOwner,
        otherOrgId,
      );
      expect((await dup('phone=9812345678')).map((d) => d.id)).toEqual([ravi.id]);
      expect(
        (await dup('phone=9812345678', users.otherOwner, otherOrgId)).map((d) => d.id),
      ).toEqual([theirs.id]);
    });
  });

  describe('editing and archiving', () => {
    it('updates with optimistic locking and audits only what changed', async () => {
      const ok = await as(users.sales).send('put', `/customers/${ravi.id}`, {
        ...editable(ravi),
        city: 'Surat',
        phone: '98123 99999',
        version: 1,
      });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ city: 'Surat', phone: '98123 99999', version: 2 });
      // The normalised phone follows the edit.
      const res = await as(users.owner).get('/customers/duplicates?phone=9812399999');
      expect((res.body.data as DuplicateCustomerMatchDto[]).map((d) => d.id)).toEqual([ravi.id]);

      const stale = await as(users.sales).send('put', `/customers/${ravi.id}`, {
        ...editable(ravi),
        version: 1,
      });
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');

      const updated = (await auditFor(ravi.id)).filter((a) => a.action === 'customer.updated');
      expect(updated).toEqual([
        expect.objectContaining({
          actorMemberId: members.sales,
          before: { city: 'Ahmedabad', phone: '(previous value)' },
          after: { city: 'Surat', phone: '(new value)' },
        }),
      ]);
      ravi = ok.body.data as CustomerDto;
    });

    it('needs customer.edit', async () => {
      for (const userId of [users.reader, users.finance, users.limited]) {
        const res = await as(userId).send('put', `/customers/${ravi.id}`, {
          ...editable(ravi),
          version: ravi.version,
        });
        expect(res.status).toBe(403);
        expect((await as(userId).send('post', `/customers/${ravi.id}/archive`)).status).toBe(403);
      }
    });

    it('archives: hidden from lists and duplicate checks, still readable, read-only', async () => {
      const old = await createCustomer({ fullName: 'Archie Old', phone: '97000 12345' });
      expect((await as(users.sales).send('post', `/customers/${old.id}/archive`)).status).toBe(204);

      expect(await listIds('q=Archie')).toEqual([]);
      expect(await listIds('q=Archie&includeArchived=true')).toEqual([old.id]);
      const dups = await as(users.owner).get('/customers/duplicates?phone=9700012345');
      expect(dups.body.data).toEqual([]);

      const read = await as(users.reader).get(`/customers/${old.id}`);
      expect(read.status).toBe(200);
      expect(read.body.data.archivedAt).not.toBeNull();
      expect(read.body.data.version).toBe(2);

      const edit = await as(users.owner).send('put', `/customers/${old.id}`, {
        ...editable(old),
        version: 2,
      });
      expect(edit.status).toBe(422);
      expect(edit.body.error.code).toBe('INVALID_STATE');
      const again = await as(users.owner).send('post', `/customers/${old.id}/archive`);
      expect(again.status).toBe(422);
      const kyc = await as(users.owner).send('put', `/customers/${old.id}/kyc`, {
        pan: 'ABCPE1234F',
      });
      expect(kyc.status).toBe(422);
      expect(kyc.body.error.code).toBe('INVALID_STATE');

      expect((await auditFor(old.id)).map((a) => [a.action, a.actorMemberId])).toEqual([
        ['customer.created', members.owner],
        ['customer.archived', members.sales],
      ]);
    });
  });

  describe('tenant isolation', () => {
    it("another organization gets 404 for every customer route, and never lists A's customers", async () => {
      const other = as(users.otherOwner, otherOrgId);
      const base = `/customers/${ravi.id}`;
      expect((await other.get(base)).status).toBe(404);
      expect((await other.get(`${base}/kyc`)).status).toBe(404);
      expect(
        (await other.send('put', base, { ...editable(ravi), version: ravi.version })).status,
      ).toBe(404);
      expect((await other.send('post', `${base}/archive`)).status).toBe(404);
      expect((await other.send('put', `${base}/kyc`, { pan: 'ABCPE1234F' })).status).toBe(404);
      expect(
        (await other.send('post', `${base}/kyc/decision`, { decision: 'VERIFIED', version: 1 }))
          .status,
      ).toBe(404);
      expect((await other.send('post', `${base}/kyc/reveal`)).status).toBe(404);

      const theirs = await listIds('', users.otherOwner, otherOrgId);
      expect(theirs).not.toContain(ravi.id);
      expect(theirs).not.toContain(anita.id);
      expect(await listIds('q=CUS-00002', users.otherOwner, otherOrgId)).not.toContain(anita.id);
      // Nothing was changed or recorded by the attempts.
      const after = await as(users.owner).get(base);
      expect(after.body.data.version).toBe(ravi.version);
      expect(after.body.data.archivedAt).toBeNull();
    });
  });

  describe('linked leads', () => {
    const leadIds = { mine: '', others: '', deleted: '' };

    async function insertLead(input: {
      fullName: string;
      createdBy: string;
      assignedTo: string | null;
      status: LeadStatus;
      projectId?: string;
      deleted?: boolean;
    }): Promise<string> {
      const id = uuidv7();
      await withTenant(testPrisma(), { organizationId: orgId, userId: users.owner }, (tx) =>
        tx.lead.create({
          data: {
            id,
            organizationId: orgId,
            fullName: input.fullName,
            phone: '99887 76655',
            phoneNormalized: '+919988776655',
            status: input.status,
            createdByMemberId: input.createdBy,
            assignedMemberId: input.assignedTo,
            projectId: input.projectId ?? null,
            customerId: anita.id,
            convertedAt: new Date(),
            deletedAt: input.deleted ? new Date() : null,
          },
          select: { id: true },
        }),
      );
      return id;
    }

    beforeAll(async () => {
      const project = await as(users.owner).send('post', '/projects', {
        name: 'Skyline Towers',
        code: 'SKY',
        projectType: 'RESIDENTIAL',
      });
      expect(project.status).toBe(201);
      const projectId = (project.body.data as ProjectDto).id;
      leadIds.mine = await insertLead({
        fullName: 'Anita (Skyline enquiry)',
        createdBy: members.sales,
        assignedTo: members.sales,
        status: 'NEGOTIATION',
        projectId,
      });
      leadIds.others = await insertLead({
        fullName: 'Anita (walk-in)',
        createdBy: members.owner,
        assignedTo: members.owner,
        status: 'QUALIFIED',
      });
      leadIds.deleted = await insertLead({
        fullName: 'Anita (deleted)',
        createdBy: members.sales,
        assignedTo: members.sales,
        status: 'NEW',
        deleted: true,
      });
    });

    const leadsAs = async (userId: string) => {
      const res = await as(userId).get(`/customers/${anita.id}`);
      expect(res.status).toBe(200);
      const leads = (res.body.data as CustomerDetailDto).leads;
      return {
        all: leads,
        mine: leads.find((l) => l.id === leadIds.mine),
        others: leads.find((l) => l.id === leadIds.others),
      };
    };

    it('lists linked leads with canView from the lead rules; deleted leads are left out', async () => {
      const sales = await leadsAs(users.sales); // crm.lead.view_own
      expect(sales.all.map((l) => l.id).sort()).toEqual([leadIds.mine, leadIds.others].sort());
      expect(sales.mine).toEqual({
        id: leadIds.mine,
        fullName: 'Anita (Skyline enquiry)',
        status: 'NEGOTIATION',
        projectName: 'Skyline Towers',
        canView: true,
      });
      expect(sales.others).toMatchObject({
        canView: false,
        status: 'QUALIFIED',
        projectName: null,
      });

      const owner = await leadsAs(users.owner);
      expect([owner.mine?.canView, owner.others?.canView]).toEqual([true, true]);
      const reader = await leadsAs(users.reader); // crm.lead.view_all (read only)
      expect([reader.mine?.canView, reader.others?.canView]).toEqual([true, true]);
    });

    it('members without CRM access see the leads as names only', async () => {
      const finance = await leadsAs(users.finance); // no CRM permission, project.view
      expect([finance.mine?.canView, finance.others?.canView]).toEqual([false, false]);
      expect(finance.mine?.projectName).toBe('Skyline Towers');

      const limited = await leadsAs(users.limited); // customer.view only: no project either
      expect(limited.mine).toMatchObject({ canView: false, projectName: null });
    });
  });

  describe('concurrent code allocation', () => {
    it('gives distinct consecutive codes under concurrency, per organization', async () => {
      const ownerX = await createUser('Race Owner X');
      const ownerY = await createUser('Race Owner Y');
      const orgX = (await createOrganization(ownerX.id, 'Race X')).id;
      const orgY = (await createOrganization(ownerY.id, 'Race Y')).id;

      const make = (userId: string, org: string, i: number) =>
        as(userId, org).send('post', '/customers', {
          fullName: `Racer ${i}`,
          phone: `98000 ${String(10000 + i)}`,
        });
      const responses = await Promise.all([
        ...Array.from({ length: 10 }, (_, i) => make(ownerX.id, orgX, i)),
        ...Array.from({ length: 4 }, (_, i) => make(ownerY.id, orgY, i)),
      ]);
      expect(responses.map((r) => r.status)).toEqual(Array.from({ length: 14 }, () => 201));
      const codes = responses.map((r) => (r.body.data as CustomerDto).customerCode);
      const expected = (n: number) =>
        Array.from({ length: n }, (_, i) => `CUS-${String(i + 1).padStart(5, '0')}`);
      expect(codes.slice(0, 10).sort()).toEqual(expected(10));
      expect(codes.slice(10).sort()).toEqual(expected(4));

      const next = await make(ownerX.id, orgX, 99);
      expect((next.body.data as CustomerDto).customerCode).toBe('CUS-00011');
    }, 30_000);
  });
});
