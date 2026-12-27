import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CustomerDto,
  DuplicateMatchesDto,
  FollowUpDto,
  LeadDto,
  LeadSummaryDto,
  PermissionKey,
  RoleDto,
  SiteVisitDto,
} from '@buildora/shared';
import { addMember, createUser, disconnectTestClients } from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';
import {
  auditFor,
  createCrmWorld,
  createLead,
  data,
  errorCode,
  errorFields,
  getLead,
  phone,
  type CrmWorld,
} from './crm-world.js';

const HOUR = 3_600_000;
const inHours = (n: number) => new Date(Date.now() + n * HOUR).toISOString();

/**
 * Phase 6.2 second review: security and workflow fixes (duplicate check leak, personal
 * data in the audit log, PAN reveal permission, visited-project check, follow-ups that
 * follow the lead, closing out lost/deleted leads, WON read-only, input edge cases).
 */
describe.skipIf(!hasTestDatabase)('CRM & customers hardening (Phase 6.2 review)', () => {
  let w: CrmWorld;
  /** Extra members with exactly the listed permissions (user ids, for the API header). */
  const extra: Record<string, string> = {};

  async function memberWith(
    key: string,
    permissions: PermissionKey[],
    projectId?: string,
  ): Promise<void> {
    const user = await createUser(`Hardening ${key}`);
    const memberId = await addMember(w.orgId, w.users.owner, user.id, []);
    const role = await w.as('owner').send('post', '/roles', { name: `H ${key}`, permissions });
    expect(role.status, JSON.stringify(role.body)).toBe(201);
    const roleIds = [data<RoleDto>(role).id];
    const grant = projectId
      ? await w
          .as('owner')
          .send('put', `/members/${memberId}/project-roles`, { projectId, roleIds })
      : await w.as('owner').send('put', `/members/${memberId}/roles`, { roleIds });
    expect(grant.status, JSON.stringify(grant.body)).toBe(204);
    extra[key] = user.id;
  }

  /** Requests as one of the extra members. */
  const asX = (key: string) => {
    (w.users as Record<string, string>)[`x-${key}`] = extra[key] ?? '';
    return w.as(`x-${key}` as never);
  };

  beforeAll(async () => {
    w = await createCrmWorld();
    await memberWith('creatorOnly', ['crm.lead.create']);
    await memberWith('auditor', ['org.audit.view']);
    await memberWith('kycOnly', ['crm.lead.view_all', 'customer.kyc.view']);
    await memberWith('svScoped', ['crm.lead.view_all', 'crm.site_visit.manage'], w.projects.p1);
  }, 180_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('security', () => {
    it('the duplicate check only COUNTS leads you cannot open (no name, status or owner)', async () => {
      const secret = phone();
      await createLead(w, 'manager', {
        fullName: 'Hidden Buyer',
        phone: secret,
        projectId: w.projects.p2, // the scoped salesperson works only in SKY (p1)
        assignedMemberId: w.members.manager,
      });
      for (const res of [
        await w.as('scoped').get(`/crm/duplicates?phone=${secret}`),
        await asX('creatorOnly').get(`/crm/duplicates?phone=${secret}`),
      ]) {
        expect(res.status).toBe(200);
        const body = data<DuplicateMatchesDto>(res);
        expect(body.leads).toEqual([]);
        expect(body.hiddenLeadCount).toBe(1);
        expect(JSON.stringify(res.body)).not.toContain('Hidden Buyer');
        expect(JSON.stringify(res.body)).not.toContain(w.members.manager);
      }
      // The manager (sees all leads) still gets the details.
      const forManager = data<DuplicateMatchesDto>(
        await w.as('manager').get(`/crm/duplicates?phone=${secret}`),
      );
      expect(forManager.leads[0]).toMatchObject({ fullName: 'Hidden Buyer' });
      expect(forManager.hiddenLeadCount).toBe(0);
    });

    it('the audit log never holds customer contact details (only that they changed)', async () => {
      const created = await w.as('owner').send('post', '/customers', {
        fullName: 'Privacy Person',
        phone: '9811122233',
        email: 'privacy.person@mail.test',
        dateOfBirth: '1980-01-02',
        addressLine: '12 Secret Lane',
        pincode: '380001',
        city: 'Ahmedabad',
        notes: 'Prefers calls after 6pm',
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const customer = data<CustomerDto>(created);
      const updated = await w.as('owner').send('put', `/customers/${customer.id}`, {
        fullName: 'Privacy Person',
        phone: '9811122299',
        email: 'new.privacy@mail.test',
        dateOfBirth: '1980-01-02',
        addressLine: '99 New Street',
        pincode: '380001',
        city: 'Surat',
        notes: 'Prefers calls after 6pm',
        version: customer.version,
      });
      expect(updated.status, JSON.stringify(updated.body)).toBe(200);

      const rows = await auditFor(w, customer.id);
      const text = JSON.stringify(rows);
      for (const secret of [
        '9811122233',
        '9811122299',
        'privacy.person@mail.test',
        'new.privacy@mail.test',
        '12 Secret Lane',
        '99 New Street',
        '1980-01-02',
        '380001',
        'Prefers calls',
      ]) {
        expect(text).not.toContain(secret);
      }
      const created_ = rows.find((r) => r.action === 'customer.created');
      expect(created_?.after).toMatchObject({
        fullName: 'Privacy Person',
        city: 'Ahmedabad',
        phone: '(new value)',
        email: '(new value)',
      });
      const update = rows.find((r) => r.action === 'customer.updated');
      expect(update?.before).toEqual({
        city: 'Ahmedabad',
        phone: '(previous value)',
        email: '(previous value)',
        addressLine: '(previous value)',
      });
      expect(update?.after).toEqual({
        city: 'Surat',
        phone: '(new value)',
        email: '(new value)',
        addressLine: '(new value)',
      });
    });

    it('revealing a PAN needs customer.view as well as customer.kyc.view', async () => {
      const created = await w
        .as('owner')
        .send('post', '/customers', { fullName: 'Pan Holder', phone: phone() });
      const id = data<CustomerDto>(created).id;
      const kyc = await w.as('owner').send('put', `/customers/${id}/kyc`, { pan: 'ABCPE1234F' });
      expect(kyc.status, JSON.stringify(kyc.body)).toBe(200);

      const denied = await asX('kycOnly').send('post', `/customers/${id}/kyc/reveal`);
      expect(denied.status).toBe(403);
      expect(JSON.stringify(denied.body)).not.toContain('ABCPE1234F');
      const allowed = await w.as('owner').send('post', `/customers/${id}/kyc/reveal`);
      expect(data<{ pan: string }>(allowed).pan).toBe('ABCPE1234F');
    });

    it('changing a site visit needs crm.site_visit.manage in the VISITED project too', async () => {
      const lead = await createLead(w, 'manager', { projectId: w.projects.p1 });
      const visit = await w.as('manager').send('post', `/crm/leads/${lead.id}/site-visits`, {
        projectId: w.projects.p2,
        scheduledAt: inHours(24),
      });
      expect(visit.status, JSON.stringify(visit.body)).toBe(201);
      const v = data<SiteVisitDto>(visit);
      const res = await asX('svScoped').send('put', `/crm/site-visits/${v.id}`, {
        status: 'CANCELLED',
        version: v.version,
      });
      expect(res.status).toBe(403);
    });

    it('emails with mailto parameter characters are rejected', async () => {
      for (const email of ['victim?bcc=spy@evil.test', 'x&cc=spy@evil.test', 'a#b@c.test']) {
        const res = await w
          .as('owner')
          .send('post', '/crm/leads', { fullName: 'Mail Test', phone: phone(), email });
        expect(res.status, email).toBe(422);
        expect(errorFields(res)).toContain('email');
      }
      // Everyday addresses still work.
      await createLead(w, 'owner', { email: "o'neil.r+crm@mail.example.in" });
    });
  });

  describe('lead workflow', () => {
    it('reassigning moves the previous owner’s pending follow-ups to the new owner', async () => {
      const lead = await createLead(w, 'manager', { assignedMemberId: w.members.exec1 });
      const fu = await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/follow-ups`, { dueAt: inHours(-30) });
      expect(fu.status).toBe(201);
      const f = data<FollowUpDto>(fu);

      const current = await getLead(w, lead.id);
      const moved = await w.as('manager').send('post', `/crm/leads/${lead.id}/assign`, {
        memberId: w.members.exec2,
        version: current.version,
      });
      expect(moved.status).toBe(200);
      const mine = data<FollowUpDto[]>(
        await w.as('exec2').get('/crm/follow-ups?scope=mine&pageSize=100'),
      );
      expect(mine.find((x) => x.id === f.id)?.assignedTo.id).toBe(w.members.exec2);
      expect(
        (await w.as('exec2').send('post', `/crm/follow-ups/${f.id}/complete`, { status: 'DONE' }))
          .status,
      ).toBe(200);

      // Unassigning hands pending follow-ups to the person who unassigned.
      const fu2 = data<FollowUpDto>(
        await w
          .as('exec2')
          .send('post', `/crm/leads/${lead.id}/follow-ups`, { dueAt: inHours(10) }),
      );
      const again = await getLead(w, lead.id);
      const unassigned = await w
        .as('manager')
        .send('post', `/crm/leads/${lead.id}/assign`, { memberId: null, version: again.version });
      expect(unassigned.status).toBe(200);
      const managers = data<FollowUpDto[]>(
        await w.as('manager').get('/crm/follow-ups?scope=mine&pageSize=100'),
      );
      expect(managers.some((x) => x.id === fu2.id)).toBe(true);
    });

    it('marking a lead LOST cancels its follow-ups and visits; a new lost reason is saved', async () => {
      const lead = await createLead(w, 'exec1', { projectId: w.projects.p1 });
      await w.as('exec1').send('post', `/crm/leads/${lead.id}/follow-ups`, { dueAt: inHours(-50) });
      const visit = await w.as('exec1').send('post', `/crm/leads/${lead.id}/site-visits`, {
        projectId: w.projects.p1,
        scheduledAt: inHours(20),
      });
      expect(visit.status, JSON.stringify(visit.body)).toBe(201);
      const before = data<LeadSummaryDto>(await w.as('exec1').get('/crm/leads/summary'));

      const current = await getLead(w, lead.id);
      const lost = await w.as('exec1').send('post', `/crm/leads/${lead.id}/status`, {
        status: 'LOST',
        lostReason: 'Budget',
        version: current.version,
      });
      expect(lost.status).toBe(200);
      const after = data<LeadDto>(lost);
      expect(after.nextFollowUpAt).toBeNull();
      const summary = data<LeadSummaryDto>(await w.as('exec1').get('/crm/leads/summary'));
      expect(summary.overdueFollowUps).toBe(before.overdueFollowUps - 1);
      expect(summary.upcomingSiteVisits).toBe(before.upcomingSiteVisits - 1);
      const visits = data<SiteVisitDto[]>(
        await w.as('exec1').get(`/crm/leads/${lead.id}/site-visits`),
      );
      expect(visits.map((v) => v.status)).toEqual(['CANCELLED']);

      const reason = await w.as('exec1').send('post', `/crm/leads/${lead.id}/status`, {
        status: 'LOST',
        lostReason: 'Bought elsewhere',
        version: after.version,
      });
      expect(reason.status).toBe(200);
      expect(data<LeadDto>(reason).lostReason).toBe('Bought elsewhere');
    });

    it('deleting a lead cancels its scheduled site visits', async () => {
      const lead = await createLead(w, 'owner', { projectId: w.projects.p1 });
      const visit = await w.as('owner').send('post', `/crm/leads/${lead.id}/site-visits`, {
        projectId: w.projects.p1,
        scheduledAt: inHours(10),
      });
      expect(visit.status).toBe(201);
      expect((await w.as('owner').send('delete', `/crm/leads/${lead.id}`)).status).toBe(204);
      const row = await w.db((tx) =>
        tx.siteVisit.findFirstOrThrow({
          where: { id: data<SiteVisitDto>(visit).id },
          select: { status: true },
        }),
      );
      expect(row.status).toBe('CANCELLED');
    });

    it('a WON lead is read-only: no notes, follow-up outcomes or visit changes', async () => {
      const lead = await createLead(w, 'owner', { projectId: w.projects.p1 });
      const fu = data<FollowUpDto>(
        await w.as('owner').send('post', `/crm/leads/${lead.id}/follow-ups`, { dueAt: inHours(5) }),
      );
      const v = data<SiteVisitDto>(
        await w.as('owner').send('post', `/crm/leads/${lead.id}/site-visits`, {
          projectId: w.projects.p1,
          scheduledAt: inHours(10),
        }),
      );
      // WON is only ever set by a confirmed booking (Phase 6.3): simulate it.
      await w.db((tx) => tx.lead.update({ where: { id: lead.id }, data: { status: 'WON' } }));

      const attempts = [
        await w
          .as('owner')
          .send('post', `/crm/leads/${lead.id}/activities`, { type: 'CALL', body: 'after won' }),
        await w
          .as('owner')
          .send('post', `/crm/follow-ups/${fu.id}/complete`, { status: 'CANCELLED' }),
        await w.as('owner').send('put', `/crm/site-visits/${v.id}`, {
          status: 'COMPLETED',
          feedback: 'x',
          version: v.version,
        }),
      ];
      expect(attempts.map((r) => errorCode(r))).toEqual([
        'INVALID_STATE',
        'INVALID_STATE',
        'INVALID_STATE',
      ]);
    });
  });

  describe('input edge cases', () => {
    it('an empty id parameter means "not given", never a 500 or an unassignment', async () => {
      const members = await w.as('owner').get('/crm/assignable-members?projectId=');
      expect(members.status).toBe(200);
      const lead = await createLead(w, 'owner');
      const res = await w
        .as('owner')
        .send('post', `/crm/leads/${lead.id}/assign`, { memberId: '', version: lead.version });
      expect(res.status).toBe(422);
      expect((await getLead(w, lead.id)).assignedTo).not.toBeNull();
    });

    it('impossible dates are rejected instead of rolling over', async () => {
      const lead = await createLead(w, 'exec1');
      for (const dueAt of ['2027-02-30T10:00Z', '2027-04-31T10:00:00Z', '2027-05-01T24:30Z']) {
        const res = await w.as('exec1').send('post', `/crm/leads/${lead.id}/follow-ups`, { dueAt });
        expect(res.status, dueAt).toBe(422);
        expect(errorFields(res)).toContain('dueAt');
      }
    });

    it('a text search containing digits does not match phone numbers', async () => {
      const lead = await createLead(w, 'owner', { fullName: 'Zebra Zed', phone: '9811111234' });
      const text = data<LeadDto[]>(
        await w.as('owner').get(`/crm/leads?q=${encodeURIComponent('Tower 1234')}&pageSize=100`),
      );
      expect(text.some((l) => l.id === lead.id)).toBe(false);
      const digits = data<LeadDto[]>(await w.as('owner').get('/crm/leads?q=11111234&pageSize=100'));
      expect(digits.some((l) => l.id === lead.id)).toBe(true);
    });

    it('the customer list cursor survives the cursor row being archived', async () => {
      const token = `Qz${Date.now().toString(36)}`;
      const make = async (n: number) =>
        data<CustomerDto>(
          await w
            .as('owner')
            .send('post', '/customers', { fullName: `${token} Person ${n}`, phone: phone() }),
        );
      await make(1);
      const c2 = await make(2);
      const c3 = await make(3);
      const first = await w.as('owner').get(`/customers?q=${token}&pageSize=1`);
      expect(data<CustomerDto[]>(first)[0]?.id).toBe(c3.id);
      const cursor = (first.body as { meta: { nextCursor: string } }).meta.nextCursor;
      expect((await w.as('owner').send('post', `/customers/${c3.id}/archive`)).status).toBe(204);
      const second = await w.as('owner').get(`/customers?q=${token}&pageSize=1&cursor=${cursor}`);
      expect(data<CustomerDto[]>(second)[0]?.id).toBe(c2.id);
    });
  });
});
