import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_LEAD_SOURCES,
  type DuplicateMatchesDto,
  type FollowUpDto,
  type LeadActivityDto,
  type LeadDto,
  type LeadSourceDto,
  type MemberRefDto,
} from '@buildora/shared';
import { withTenant } from '../../../database/tenant.js';
import { disconnectTestClients, testPrisma } from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';
import {
  auditFor,
  createCrmWorld,
  createLead,
  data,
  errorCode,
  errorFields,
  phone,
  type CrmWorld,
} from './crm-world.js';

/** Phase 6.2 CRM: lead sources, leads, visibility (own / all / per project), duplicates. */
describe.skipIf(!hasTestDatabase)('CRM leads (API)', () => {
  let w: CrmWorld;
  const ids = (res: Response) => data<{ id: string }[]>(res).map((l) => l.id);
  const tomorrow = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  beforeAll(async () => {
    w = await createCrmWorld();
  }, 120_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('lead sources', () => {
    it('every member can list them: defaults first, inactive ones included', async () => {
      const res = await w.as('hr').get('/crm/lead-sources');
      expect(res.status).toBe(200);
      const list = data<LeadSourceDto[]>(res);
      expect(list.slice(0, DEFAULT_LEAD_SOURCES.length).map((s) => s.name)).toEqual([
        ...DEFAULT_LEAD_SOURCES,
      ]);
      expect(list.find((s) => s.id === w.sources.inactive)).toMatchObject({ isActive: false });
    });

    it('managing them needs crm.settings.manage; names are unique ignoring case; audited', async () => {
      const denied = await w.as('exec1').send('post', '/crm/lead-sources', { name: 'Expo stall' });
      expect(denied.status).toBe(403);

      const created = await w.as('manager').send('post', '/crm/lead-sources', {
        name: 'Expo stall',
        sortOrder: 30,
      });
      expect(created.status).toBe(201);
      const source = data<LeadSourceDto>(created);
      expect(source).toMatchObject({ name: 'Expo stall', isActive: true, sortOrder: 30 });

      const duplicate = await w.as('manager').send('post', '/crm/lead-sources', {
        name: 'EXPO STALL',
      });
      expect(duplicate.status).toBe(409);
      expect(errorFields(duplicate)).toEqual(['name']);
      const renameClash = await w
        .as('manager')
        .send('put', `/crm/lead-sources/${source.id}`, { name: 'walk-in' });
      expect(renameClash.status).toBe(409);

      const updated = await w.as('manager').send('put', `/crm/lead-sources/${source.id}`, {
        name: 'Expo Stall',
        isActive: false,
        sortOrder: 31,
      });
      expect(updated.status).toBe(200);
      expect(data<LeadSourceDto>(updated)).toMatchObject({ name: 'Expo Stall', isActive: false });

      const audit = await auditFor(w, source.id);
      expect(audit.map((a) => a.action)).toEqual(['lead_source.created', 'lead_source.updated']);
      expect(audit[1]?.after).toEqual({ name: 'Expo Stall', isActive: false, sortOrder: 31 });

      // Another organization's source does not exist here.
      const foreign = await w
        .as('manager')
        .send('put', `/crm/lead-sources/${w.sources.foreign}`, { name: 'Hijacked' });
      expect(foreign.status).toBe(404);
    });
  });

  describe('creating leads', () => {
    it('a sales executive creates a lead: assigned to them, contacts normalised, money exact', async () => {
      const res = await w.as('exec1').send('post', '/crm/leads', {
        fullName: 'Ravi Shah',
        phone: '098123 45678',
        email: ' Ravi.Shah@Example.COM ',
        city: 'Ahmedabad',
        projectId: w.projects.p1,
        sourceId: w.sources.walkIn,
        preferredUnitType: 'APARTMENT',
        preferredConfiguration: '2BHK',
        budgetMin: '4500000.5',
        budgetMax: 7500000,
      });
      expect(res.status).toBe(201);
      const lead = data<LeadDto>(res);
      expect(lead).toMatchObject({
        fullName: 'Ravi Shah',
        phone: '098123 45678',
        email: 'Ravi.Shah@Example.COM',
        status: 'NEW',
        assignedTo: { id: w.members.exec1, name: w.names.exec1 },
        createdBy: { id: w.members.exec1, name: w.names.exec1 },
        project: { id: w.projects.p1, code: 'SKY', name: 'Project SKY' },
        source: { id: w.sources.walkIn, name: 'Walk-in' },
        budgetMin: '4500000.50',
        budgetMax: '7500000.00',
        customer: null,
        nextFollowUpAt: null,
        lastActivityAt: null,
        version: 1,
      });
      const stored = await w.db((tx) =>
        tx.lead.findFirstOrThrow({
          where: { id: lead.id },
          select: { phoneNormalized: true, emailNormalized: true },
        }),
      );
      expect(stored).toEqual({
        phoneNormalized: '+919812345678',
        emailNormalized: 'ravi.shah@example.com',
      });

      const [created] = await auditFor(w, lead.id);
      expect(created).toMatchObject({ action: 'lead.created', entityLabel: 'Ravi Shah' });
      expect(created?.after).toMatchObject({
        fullName: 'Ravi Shah',
        status: 'NEW',
        project: 'Project SKY',
        source: 'Walk-in',
        assignedTo: w.names.exec1,
        budgetMin: '4500000.50',
      });
      // Contact details never reach the append-only audit log.
      const json = JSON.stringify(created).toLowerCase();
      expect(json).not.toContain('98123');
      expect(json).not.toContain('example.com');
    });

    it('the source must be an ACTIVE source of this organization', async () => {
      for (const sourceId of [w.sources.inactive, w.sources.foreign]) {
        const res = await w
          .as('exec1')
          .send('post', '/crm/leads', { fullName: 'Asha Rao', phone: phone(), sourceId });
        expect(res.status).toBe(422);
        expect(errorFields(res)).toEqual(['sourceId']);
      }
    });

    it('the project must exist here (404) and be active (INVALID_STATE)', async () => {
      const foreign = await w.as('manager').send('post', '/crm/leads', {
        fullName: 'Asha Rao',
        phone: phone(),
        projectId: w.projects.foreign,
      });
      expect(foreign.status).toBe(404);
      const archived = await w.as('manager').send('post', '/crm/leads', {
        fullName: 'Asha Rao',
        phone: phone(),
        projectId: w.projects.archived,
      });
      expect(archived.status).toBe(422);
      expect(errorCode(archived)).toBe('INVALID_STATE');
    });

    it('creating for someone else needs crm.lead.assign; they must be able to see the lead', async () => {
      const denied = await w.as('exec1').send('post', '/crm/leads', {
        fullName: 'Asha Rao',
        phone: phone(),
        assignedMemberId: w.members.exec2,
      });
      expect(denied.status).toBe(403);

      const ok = await createLead(w, 'manager', {
        projectId: w.projects.p1,
        assignedMemberId: w.members.exec2,
      });
      expect(ok.assignedTo).toEqual({ id: w.members.exec2, name: w.names.exec2 });

      const refused: [string, string | null][] = [
        [w.members.hr, w.projects.p1], // no CRM access
        [w.members.suspended, w.projects.p1], // not active
        [w.members.scoped, w.projects.p2], // CRM access only in SKY
        [w.members.scoped, null],
        ['0195f0c4-0000-7000-8000-000000000000', w.projects.p1], // not a member
      ];
      for (const [assignedMemberId, projectId] of refused) {
        const res = await w.as('manager').send('post', '/crm/leads', {
          fullName: 'Asha Rao',
          phone: phone(),
          projectId,
          assignedMemberId,
        });
        expect(res.status, `${assignedMemberId} in ${projectId}`).toBe(422);
        expect(errorFields(res)).toEqual(['assignedMemberId']);
      }
      const scoped = await createLead(w, 'manager', {
        projectId: w.projects.p1,
        assignedMemberId: w.members.scoped,
      });
      expect(scoped.assignedTo?.id).toBe(w.members.scoped);
    });

    it('validates input and never takes server-owned fields from the body', async () => {
      const badPhone = await w.as('exec1').send('post', '/crm/leads', {
        fullName: 'Asha Rao',
        phone: '12345',
      });
      expect(badPhone.status).toBe(422);
      const budgets = await w.as('exec1').send('post', '/crm/leads', {
        fullName: 'Asha Rao',
        phone: phone(),
        budgetMin: '9000000',
        budgetMax: '100',
      });
      expect(budgets.status).toBe(422);
      const lead = await createLead(w, 'exec1', {
        status: 'WON',
        organizationId: w.otherOrgId,
        customerId: '0195f0c4-0000-7000-8000-000000000000',
      });
      expect(lead).toMatchObject({ status: 'NEW', customer: null });
    });
  });

  describe('who sees which lead', () => {
    let own: LeadDto;
    let colleagues: LeadDto;
    let givenToExec1: LeadDto;
    let managers: LeadDto;

    beforeAll(async () => {
      own = await createLead(w, 'exec1', { fullName: 'Vis Own', projectId: w.projects.p1 });
      colleagues = await createLead(w, 'exec2', { fullName: 'Vis Colleague' });
      givenToExec1 = await createLead(w, 'manager', {
        fullName: 'Vis Given',
        projectId: w.projects.p2,
        assignedMemberId: w.members.exec1,
      });
      managers = await createLead(w, 'manager', { fullName: 'Vis Manager' });
    });

    it('a sales executive sees only leads assigned to or created by them', async () => {
      const visible = ids(await w.as('exec1').get('/crm/leads?q=Vis&pageSize=100'));
      expect(visible).toEqual(expect.arrayContaining([own.id, givenToExec1.id]));
      expect(visible).not.toContain(colleagues.id);
      expect(visible).not.toContain(managers.id);
      expect((await w.as('exec1').get(`/crm/leads/${colleagues.id}`)).status).toBe(404);
      expect((await w.as('exec2').get(`/crm/leads/${own.id}`)).status).toBe(404);
      // Invisible means 404 for actions too, never 403 (no existence leak).
      const edit = await w.as('exec2').send('post', `/crm/leads/${own.id}/status`, {
        status: 'QUALIFIED',
        version: 1,
      });
      expect(edit.status).toBe(404);
    });

    it('managers, read-only members and lead viewers see all leads', async () => {
      for (const person of ['manager', 'reader', 'viewer'] as const) {
        const visible = ids(await w.as(person).get('/crm/leads?q=Vis&pageSize=100'));
        expect(visible).toEqual(
          expect.arrayContaining([own.id, colleagues.id, givenToExec1.id, managers.id]),
        );
      }
    });

    it('read-only members cannot change anything (403)', async () => {
      const create = await w
        .as('reader')
        .send('post', '/crm/leads', { fullName: 'Nope Lead', phone: phone() });
      expect(create.status).toBe(403);
      const edit = await w.as('reader').send('put', `/crm/leads/${own.id}`, {
        fullName: 'Changed',
        phone: own.phone,
        version: own.version,
      });
      expect(edit.status).toBe(403);
      const note = await w
        .as('reader')
        .send('post', `/crm/leads/${own.id}/activities`, { type: 'NOTE', body: 'Hi' });
      expect(note.status).toBe(403);
    });

    it('members without any CRM permission (HR) get 403 everywhere', async () => {
      for (const path of [
        '/crm/leads',
        '/crm/leads/summary',
        `/crm/leads/${own.id}`,
        '/crm/follow-ups',
        '/crm/site-visits',
        `/crm/duplicates?phone=${own.phone}`,
        '/crm/assignable-members',
      ]) {
        expect((await w.as('hr').get(path)).status, path).toBe(403);
      }
      const create = await w
        .as('hr')
        .send('post', '/crm/leads', { fullName: 'Nope Lead', phone: phone() });
      expect(create.status).toBe(403);
    });

    it('another organization cannot see or change the leads (404, RLS)', async () => {
      expect((await w.as('otherOwner').get(`/crm/leads/${own.id}`)).status).toBe(404);
      const edit = await w.as('otherOwner').send('put', `/crm/leads/${own.id}`, {
        fullName: 'Hijacked',
        phone: phone(),
        version: 1,
      });
      expect(edit.status).toBe(404);
      const del = await w.as('otherOwner').send('delete', `/crm/leads/${own.id}`);
      expect(del.status).toBe(404);
      expect(ids(await w.as('otherOwner').get('/crm/leads?pageSize=100'))).not.toContain(own.id);
      const dupes = data<DuplicateMatchesDto>(
        await w.as('otherOwner').get(`/crm/duplicates?phone=${own.phone}`),
      );
      expect(dupes.leads).toEqual([]);
      // Not a member of this organization at all: the organization "does not exist".
      const outsider = await w.as('otherOwner', w.orgId).get('/crm/leads');
      expect(outsider.status).toBe(404);
      // Row-Level Security: even a raw query in the other tenant's context finds nothing.
      const count = await withTenant(
        testPrisma(),
        { organizationId: w.otherOrgId, userId: w.users.otherOwner },
        (tx) => tx.lead.count({ where: { id: own.id } }),
      );
      expect(count).toBe(0);
    });

    it('a member with CRM access in ONE project works only there', async () => {
      const mine = await createLead(w, 'scoped', {
        fullName: 'Vis Scoped',
        projectId: w.projects.p1,
      });
      expect(mine.assignedTo?.id).toBe(w.members.scoped);

      // PARK is invisible to Sunil (404); no project needs organization-wide access (403).
      const park = await w.as('scoped').send('post', '/crm/leads', {
        fullName: 'Vis Park',
        phone: phone(),
        projectId: w.projects.p2,
      });
      expect(park.status).toBe(404);
      const noProject = await w
        .as('scoped')
        .send('post', '/crm/leads', { fullName: 'Vis None', phone: phone() });
      expect(noProject.status).toBe(403);
      expect(errorFields(noProject)).toEqual(['projectId']);

      // Own leads in SKY only: not exec1's SKY lead, nothing in PARK.
      const assignedHere = await createLead(w, 'manager', {
        fullName: 'Vis For Scoped',
        projectId: w.projects.p1,
        assignedMemberId: w.members.scoped,
      });
      const visible = ids(await w.as('scoped').get('/crm/leads?pageSize=100'));
      expect(visible).toEqual(expect.arrayContaining([mine.id, assignedHere.id]));
      expect(visible).not.toContain(own.id);
      expect(visible).not.toContain(givenToExec1.id);
      expect((await w.as('scoped').get(`/crm/leads/${own.id}`)).status).toBe(404);
      // No crm.lead.assign anywhere → the route refuses.
      const assign = await w.as('scoped').send('post', `/crm/leads/${mine.id}/assign`, {
        memberId: w.members.exec1,
        version: 1,
      });
      expect(assign.status).toBe(403);
    });

    it('assignable members: active people who could see a lead in that project', async () => {
      const names = async (query: string) =>
        data<MemberRefDto[]>(await w.as('manager').get(`/crm/assignable-members${query}`)).map(
          (m) => m.id,
        );
      const inSky = await names(`?projectId=${w.projects.p1}`);
      expect(inSky).toEqual(
        expect.arrayContaining([
          w.members.exec1,
          w.members.exec2,
          w.members.manager,
          w.members.scoped,
        ]),
      );
      expect(inSky).not.toContain(w.members.hr);
      expect(inSky).not.toContain(w.members.suspended);
      expect(await names(`?projectId=${w.projects.p2}`)).not.toContain(w.members.scoped);
      const anywhere = await names('');
      expect(anywhere).toContain(w.members.exec1);
      expect(anywhere).not.toContain(w.members.scoped);

      expect((await w.as('exec1').get('/crm/assignable-members')).status).toBe(403);
      const foreign = await w
        .as('manager')
        .get(`/crm/assignable-members?projectId=${w.projects.foreign}`);
      expect(foreign.status).toBe(404);
    });
  });

  describe('editing a lead', () => {
    it('uses optimistic locking and audits the diff without personal data', async () => {
      const lead = await createLead(w, 'exec1', {
        fullName: 'Meera Iyer',
        email: 'meera@example.in',
        city: 'Pune',
        projectId: w.projects.p1,
      });
      const body = {
        fullName: 'Meera Iyer',
        phone: phone(),
        email: 'Meera.Iyer@Example.in',
        city: 'Mumbai',
        projectId: w.projects.p1,
        notes: 'Wants a corner flat',
        version: 1,
      };
      const ok = await w.as('exec1').send('put', `/crm/leads/${lead.id}`, body);
      expect(ok.status).toBe(200);
      expect(data<LeadDto>(ok)).toMatchObject({ city: 'Mumbai', version: 2 });
      const stale = await w
        .as('exec1')
        .send('put', `/crm/leads/${lead.id}`, { ...body, city: 'Nagpur' });
      expect(stale.status).toBe(409);
      expect(errorCode(stale)).toBe('VERSION_CONFLICT');

      const stored = await w.db((tx) =>
        tx.lead.findFirstOrThrow({
          where: { id: lead.id },
          select: { phoneNormalized: true, emailNormalized: true, city: true },
        }),
      );
      expect(stored).toEqual({
        phoneNormalized: `+91${body.phone}`,
        emailNormalized: 'meera.iyer@example.in',
        city: 'Mumbai',
      });

      const updated = (await auditFor(w, lead.id)).filter((a) => a.action === 'lead.updated');
      expect(updated).toHaveLength(1);
      expect(updated[0]?.before).toEqual({
        city: 'Pune',
        phone: '(previous value)',
        email: '(previous value)',
        notes: null,
      });
      expect(updated[0]?.after).toEqual({
        city: 'Mumbai',
        phone: '(new value)',
        email: '(new value)',
        notes: '(new value)',
      });
      expect(JSON.stringify(updated).toLowerCase()).not.toContain('example.in');
    });

    it('moving to another project needs CRM access there; the owner must still see it', async () => {
      const lead = await createLead(w, 'scoped', { projectId: w.projects.p1 });
      const base = { fullName: lead.fullName, phone: lead.phone, version: lead.version };
      const toPark = await w
        .as('scoped')
        .send('put', `/crm/leads/${lead.id}`, { ...base, projectId: w.projects.p2 });
      expect(toPark.status).toBe(404);
      const toNone = await w
        .as('scoped')
        .send('put', `/crm/leads/${lead.id}`, { ...base, projectId: null });
      expect(toNone.status).toBe(403);
      // The manager may move leads to PARK, but Sunil (the owner) could not open it there.
      const blocked = await w
        .as('manager')
        .send('put', `/crm/leads/${lead.id}`, { ...base, projectId: w.projects.p2 });
      expect(blocked.status).toBe(422);
      expect(errorFields(blocked)).toEqual(['projectId']);
      const archived = await w
        .as('manager')
        .send('put', `/crm/leads/${lead.id}`, { ...base, projectId: w.projects.archived });
      expect(archived.status).toBe(422);
      expect(errorCode(archived)).toBe('INVALID_STATE');

      const mine = await createLead(w, 'exec1', { projectId: w.projects.p1 });
      const moved = await w.as('exec1').send('put', `/crm/leads/${mine.id}`, {
        fullName: mine.fullName,
        phone: mine.phone,
        projectId: w.projects.p2,
        version: 1,
      });
      expect(moved.status).toBe(200);
      expect(data<LeadDto>(moved).project?.id).toBe(w.projects.p2);
      const audit = (await auditFor(w, mine.id)).find((a) => a.action === 'lead.updated');
      expect(audit).toMatchObject({
        before: { project: 'Project SKY' },
        after: { project: 'Project PARK' },
      });
    });
  });

  describe('status', () => {
    it('moves through the pipeline with a timeline entry and an audit record', async () => {
      const lead = await createLead(w, 'exec1', { projectId: w.projects.p1 });
      const res = await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/status`, { status: 'QUALIFIED', version: 1 });
      expect(res.status).toBe(200);
      const after = data<LeadDto>(res);
      expect(after).toMatchObject({ status: 'QUALIFIED', version: 2 });
      expect(Date.parse(after.statusChangedAt)).toBeGreaterThanOrEqual(
        Date.parse(lead.statusChangedAt),
      );
      const timeline = data<LeadActivityDto[]>(
        await w.as('exec1').get(`/crm/leads/${lead.id}/activities`),
      );
      expect(timeline[0]).toMatchObject({
        type: 'STATUS_CHANGE',
        body: 'New → Qualified',
        canDelete: false,
        createdBy: { id: w.members.exec1, name: w.names.exec1 },
      });
      expect(after.lastActivityAt).toBe(timeline[0]?.occurredAt);
      const audit = (await auditFor(w, lead.id)).find((a) => a.action === 'lead.status_changed');
      expect(audit).toMatchObject({
        before: { status: 'NEW', lostReason: null },
        after: { status: 'QUALIFIED', lostReason: null },
      });
    });

    it('LOST needs a reason, which is cleared when the lead is reopened', async () => {
      const lead = await createLead(w, 'exec1');
      const noReason = await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/status`, { status: 'LOST', version: 1 });
      expect(noReason.status).toBe(422);
      const lost = await w.as('exec1').send('post', `/crm/leads/${lead.id}/status`, {
        status: 'LOST',
        lostReason: 'Bought elsewhere',
        version: 1,
      });
      expect(data<LeadDto>(lost)).toMatchObject({ status: 'LOST', lostReason: 'Bought elsewhere' });
      const timeline = data<LeadActivityDto[]>(
        await w.as('exec1').get(`/crm/leads/${lead.id}/activities`),
      );
      expect(timeline[0]?.body).toBe('New → Lost · Reason: Bought elsewhere');
      const reopened = await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/status`, { status: 'CONTACTED', version: 2 });
      expect(data<LeadDto>(reopened)).toMatchObject({
        status: 'CONTACTED',
        lostReason: null,
        version: 3,
      });
      // Lost leads get no new follow-ups.
      await w.as('exec1').send('post', `/crm/leads/${lead.id}/status`, {
        status: 'LOST',
        lostReason: 'Not interested',
        version: 3,
      });
      const followUp = await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/follow-ups`, { dueAt: tomorrow() });
      expect(followUp.status).toBe(422);
      expect(errorCode(followUp)).toBe('INVALID_STATE');
    });

    it('the same status is a no-op; WON is never accepted; stale versions conflict', async () => {
      const lead = await createLead(w, 'exec1');
      const same = await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/status`, { status: 'NEW', version: 1 });
      expect(same.status).toBe(200);
      expect(data<LeadDto>(same).version).toBe(1);
      const won = await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/status`, { status: 'WON', version: 1 });
      expect(won.status).toBe(422);
      await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/status`, { status: 'QUALIFIED', version: 1 });
      const stale = await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/status`, { status: 'NEGOTIATION', version: 1 });
      expect(stale.status).toBe(409);
      expect(errorCode(stale)).toBe('VERSION_CONFLICT');
    });

    it('a won (booked) lead can no longer be changed', async () => {
      const lead = await createLead(w, 'exec1', { projectId: w.projects.p1 });
      // WON is set by the booking workflow (Phase 6.3); simulate it in the database.
      await w.db((tx) =>
        tx.lead.update({ where: { id: lead.id }, data: { status: 'WON' }, select: { id: true } }),
      );
      const attempts = [
        await w
          .as('exec1')
          .send('put', `/crm/leads/${lead.id}`, { fullName: 'X Y', phone: lead.phone, version: 1 }),
        await w
          .as('exec1')
          .send('post', `/crm/leads/${lead.id}/status`, { status: 'NEGOTIATION', version: 1 }),
        await w
          .as('manager')
          .send('post', `/crm/leads/${lead.id}/assign`, { memberId: w.members.exec2, version: 1 }),
        await w.as('manager').send('delete', `/crm/leads/${lead.id}`),
        await w.as('exec1').send('post', `/crm/leads/${lead.id}/follow-ups`, { dueAt: tomorrow() }),
        await w.as('exec1').send('post', `/crm/leads/${lead.id}/site-visits`, {
          projectId: w.projects.p1,
          scheduledAt: tomorrow(),
        }),
      ];
      for (const res of attempts) {
        expect(res.status).toBe(422);
        expect(errorCode(res)).toBe('INVALID_STATE');
      }
    });
  });

  describe('assignment', () => {
    it('needs crm.lead.assign; the new owner must be active and able to see the lead', async () => {
      const lead = await createLead(w, 'exec1', { projectId: w.projects.p1 });
      const path = `/crm/leads/${lead.id}/assign`;
      const denied = await w
        .as('exec1')
        .send('post', path, { memberId: w.members.exec2, version: 1 });
      expect(denied.status).toBe(403);
      for (const memberId of [w.members.hr, w.members.suspended]) {
        const res = await w.as('manager').send('post', path, { memberId, version: 1 });
        expect(res.status).toBe(422);
        expect(errorFields(res)).toEqual(['memberId']);
      }

      const res = await w
        .as('manager')
        .send('post', path, { memberId: w.members.exec2, version: 1 });
      expect(res.status).toBe(200);
      expect(data<LeadDto>(res)).toMatchObject({
        assignedTo: { id: w.members.exec2, name: w.names.exec2 },
        version: 2,
      });
      expect((await w.as('exec2').get(`/crm/leads/${lead.id}`)).status).toBe(200);
      expect((await w.as('exec1').get(`/crm/leads/${lead.id}`)).status).toBe(200); // creator

      const timeline = data<LeadActivityDto[]>(
        await w.as('manager').get(`/crm/leads/${lead.id}/activities`),
      );
      expect(timeline[0]).toMatchObject({
        type: 'ASSIGNMENT',
        body: `Reassigned from ${w.names.exec1} to ${w.names.exec2}`,
      });
      const audit = (await auditFor(w, lead.id)).find((a) => a.action === 'lead.assigned');
      expect(audit).toMatchObject({
        before: { assignedTo: w.names.exec1 },
        after: { assignedTo: w.names.exec2 },
      });

      const same = await w
        .as('manager')
        .send('post', path, { memberId: w.members.exec2, version: 2 });
      expect(data<LeadDto>(same).version).toBe(2);
      const unassigned = await w.as('manager').send('post', path, { memberId: null, version: 2 });
      expect(data<LeadDto>(unassigned)).toMatchObject({ assignedTo: null, version: 3 });
      const stale = await w
        .as('manager')
        .send('post', path, { memberId: w.members.exec1, version: 2 });
      expect(stale.status).toBe(409);
    });
  });

  describe('duplicate detection', () => {
    it('matches phone numbers written differently and emails ignoring case', async () => {
      const digits = phone();
      const lead = await createLead(w, 'exec1', {
        fullName: 'Dup One',
        phone: `${digits.slice(0, 5)} ${digits.slice(5)}`,
        email: 'Dup.One@Mail.test',
      });
      for (const typed of [
        `+91 ${digits}`,
        `0${digits}`,
        `91${digits}`,
        `+91-${digits.slice(0, 5)}-${digits.slice(5)}`,
      ]) {
        const res = await w.as('exec1').get(`/crm/duplicates?phone=${encodeURIComponent(typed)}`);
        expect(res.status).toBe(200);
        expect(
          data<DuplicateMatchesDto>(res).leads.map((l) => l.id),
          typed,
        ).toEqual([lead.id]);
      }
      const both = data<DuplicateMatchesDto>(
        await w
          .as('exec1')
          .get(`/crm/duplicates?phone=${digits}&email=${encodeURIComponent(' DUP.ONE@mail.TEST')}`),
      );
      expect(both.leads).toEqual([
        {
          id: lead.id,
          fullName: 'Dup One',
          status: 'NEW',
          assignedTo: { id: w.members.exec1, name: w.names.exec1 },
          matchedOn: ['phone', 'email'],
        },
      ]);
      const excluded = data<DuplicateMatchesDto>(
        await w.as('exec1').get(`/crm/duplicates?phone=${digits}&excludeLeadId=${lead.id}`),
      );
      expect(excluded.leads).toEqual([]);
      expect((await w.as('exec1').get('/crm/duplicates')).status).toBe(422);
    });

    it('leads you cannot open are only counted; customers only with customer.view', async () => {
      const digits = phone();
      const mine = await createLead(w, 'exec1', { fullName: 'Dup Mine', phone: digits });
      const theirs = await createLead(w, 'exec2', {
        fullName: 'Dup Theirs',
        phone: `+91${digits}`,
      });
      const converted = await w.as('exec2').send('post', `/crm/leads/${theirs.id}/convert`, {
        mode: 'new',
        customer: { fullName: 'Dup Theirs', phone: digits },
        version: 1,
      });
      expect(converted.status).toBe(200);
      const customerId = data<LeadDto>(converted).customer?.id;

      const forExec = data<DuplicateMatchesDto>(
        await w.as('exec1').get(`/crm/duplicates?phone=${digits}`),
      );
      // No name, status or owner of a lead exec1 cannot open — just the count.
      expect(forExec.leads.map((l) => l.id)).toEqual([mine.id]);
      expect(forExec.hiddenLeadCount).toBe(1);
      expect(forExec.customers.map((c) => c.id)).toEqual([customerId]);
      expect(forExec.customers[0]).toMatchObject({ fullName: 'Dup Theirs', matchedOn: ['phone'] });

      // The lead viewer sees every lead but holds no customer.view.
      const forViewer = data<DuplicateMatchesDto>(
        await w.as('viewer').get(`/crm/duplicates?phone=${digits}`),
      );
      expect(forViewer.leads.map((l) => l.id)).toEqual([theirs.id, mine.id]);
      expect(forViewer.hiddenLeadCount).toBe(0);
      expect(forViewer.customers).toEqual([]);

      const excluded = data<DuplicateMatchesDto>(
        await w.as('exec1').get(`/crm/duplicates?phone=${digits}&excludeCustomerId=${customerId}`),
      );
      expect(excluded.customers).toEqual([]);
      // Archived customers are not offered.
      await w.db((tx) =>
        tx.customer.update({
          where: { id: customerId },
          data: { archivedAt: new Date() },
          select: { id: true },
        }),
      );
      const afterArchive = data<DuplicateMatchesDto>(
        await w.as('exec1').get(`/crm/duplicates?phone=${digits}`),
      );
      expect(afterArchive.customers).toEqual([]);
    });
  });

  describe('deleting a lead', () => {
    it('needs crm.lead.delete; hides the lead everywhere and cancels pending follow-ups', async () => {
      const digits = phone();
      const lead = await createLead(w, 'exec1', {
        fullName: 'Gone Soon',
        phone: digits,
        projectId: w.projects.p1,
      });
      const followUp = await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/follow-ups`, { dueAt: tomorrow() });
      expect(followUp.status).toBe(201);

      expect((await w.as('exec1').send('delete', `/crm/leads/${lead.id}`)).status).toBe(403);
      expect((await w.as('manager').send('delete', `/crm/leads/${lead.id}`)).status).toBe(204);

      expect((await w.as('manager').get(`/crm/leads/${lead.id}`)).status).toBe(404);
      expect((await w.as('exec1').get(`/crm/leads/${lead.id}/activities`)).status).toBe(404);
      expect(ids(await w.as('manager').get('/crm/leads?q=Gone%20Soon'))).toEqual([]);
      const dupes = data<DuplicateMatchesDto>(
        await w.as('manager').get(`/crm/duplicates?phone=${digits}`),
      );
      expect(dupes.leads).toEqual([]);
      const mine = data<FollowUpDto[]>(
        await w.as('exec1').get('/crm/follow-ups?scope=mine&pageSize=100'),
      );
      expect(mine.map((f) => f.lead.id)).not.toContain(lead.id);

      const stored = await w.db(async (tx) => ({
        followUp: await tx.followUp.findFirstOrThrow({
          where: { id: data<FollowUpDto>(followUp).id },
          select: { status: true, outcome: true, completedByMemberId: true },
        }),
        lead: await tx.lead.findFirstOrThrow({
          where: { id: lead.id },
          select: { deletedAt: true, nextFollowUpAt: true },
        }),
      }));
      expect(stored.followUp).toEqual({
        status: 'CANCELLED',
        outcome: 'Lead deleted',
        completedByMemberId: w.members.manager,
      });
      expect(stored.lead.deletedAt).not.toBeNull();
      expect(stored.lead.nextFollowUpAt).toBeNull();
      const audit = (await auditFor(w, lead.id)).find((a) => a.action === 'lead.deleted');
      expect(audit).toMatchObject({
        entityLabel: 'Gone Soon',
        before: { fullName: 'Gone Soon', status: 'NEW', assignedTo: w.names.exec1 },
        after: { cancelledFollowUps: 1 },
      });
      expect((await w.as('manager').send('delete', `/crm/leads/${lead.id}`)).status).toBe(404);
    });

    it('a converted lead cannot be deleted', async () => {
      const lead = await createLead(w, 'exec1');
      const converted = await w.as('exec1').send('post', `/crm/leads/${lead.id}/convert`, {
        mode: 'new',
        customer: { fullName: lead.fullName, phone: lead.phone },
        version: 1,
      });
      expect(converted.status).toBe(200);
      const res = await w.as('manager').send('delete', `/crm/leads/${lead.id}`);
      expect(res.status).toBe(422);
      expect(errorCode(res)).toBe('INVALID_STATE');
    });
  });

  describe('lead list', () => {
    it('filters by search, status, project, source and assignee; newest first; paginated', async () => {
      const digits = phone();
      const alpha = await createLead(w, 'manager', {
        fullName: 'Filter Alpha',
        phone: digits,
        email: 'alpha@filter.test',
        projectId: w.projects.p2,
        sourceId: w.sources.website,
      });
      const beta = await createLead(w, 'manager', {
        fullName: 'Filter Beta',
        projectId: w.projects.p2,
        assignedMemberId: w.members.exec2,
      });
      const gamma = await createLead(w, 'manager', { fullName: 'Filter Gamma' });
      await w
        .as('manager')
        .send('post', `/crm/leads/${gamma.id}/assign`, { memberId: null, version: 1 });
      await w
        .as('manager')
        .send('post', `/crm/leads/${beta.id}/status`, { status: 'QUALIFIED', version: 1 });

      const list = async (qs: string) =>
        ids(await w.as('manager').get(`/crm/leads?pageSize=100&${qs}`));
      expect(await list('q=filter%20al')).toEqual([alpha.id]);
      expect(await list(`q=${digits.slice(2, 9)}`)).toEqual([alpha.id]);
      expect(await list('q=ALPHA@FILTER')).toEqual([alpha.id]);
      expect(await list(`q=Filter&sourceId=${w.sources.website}`)).toEqual([alpha.id]);
      expect(await list(`q=Filter&projectId=${w.projects.p2}`)).toEqual([beta.id, alpha.id]);
      expect(await list(`q=Filter&assignee=${w.members.exec2}`)).toEqual([beta.id]);
      expect(await list('q=Filter&assignee=me')).toEqual([alpha.id]);
      expect(await list('q=Filter&assignee=unassigned')).toEqual([gamma.id]);
      expect(await list('q=Filter&status=QUALIFIED,LOST')).toEqual([beta.id]);
      expect((await w.as('manager').get('/crm/leads?assignee=someone')).status).toBe(422);

      const first = await w.as('manager').get('/crm/leads?q=Filter&pageSize=2');
      expect(ids(first)).toEqual([gamma.id, beta.id]);
      const meta = (first.body as { meta: { hasMore: boolean; nextCursor: string } }).meta;
      expect(meta.hasMore).toBe(true);
      const second = await w
        .as('manager')
        .get(`/crm/leads?q=Filter&pageSize=2&cursor=${meta.nextCursor}`);
      expect(ids(second)).toEqual([alpha.id]);
    });
  });
});
