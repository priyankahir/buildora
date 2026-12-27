import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CursorPageMeta,
  FollowUpDto,
  LeadActivityDto,
  LeadDto,
  LeadSummaryDto,
  SiteVisitDto,
} from '@buildora/shared';
import { uuidv7 } from '../../../shared/ids.js';
import { disconnectTestClients } from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';
import { zonedDayBounds } from '../crm-time.js';
import {
  auditFor,
  createCrmWorld,
  createLead,
  data,
  errorCode,
  errorFields,
  getLead,
  type CrmWorld,
  type Person,
} from './crm-world.js';

const HOUR = 60 * 60 * 1000;
const inHours = (n: number) => new Date(Date.now() + n * HOUR).toISOString();
const ORG_ZONE = 'Asia/Kolkata'; // createOrganization() in src/test/db.ts

/**
 * A time that is "today" in the organization's zone (IST) but NOT today in UTC, so the
 * bucket checks fail if the server ever used UTC (or its own zone) for "today".
 */
function todayInOrgButNotInUtc(now = new Date()): Date {
  const b = zonedDayBounds(now, ORG_ZONE);
  const utcDay = now.toISOString().slice(0, 10);
  const early = new Date(b.startOfToday.getTime() + 60_000);
  const late = new Date(b.startOfTomorrow.getTime() - 60_000);
  return early.toISOString().slice(0, 10) !== utcDay ? early : late;
}

/** Phase 6.2 CRM: timeline, follow-ups, site visits, conversion, pipeline summary. */
describe.skipIf(!hasTestDatabase)('CRM workflows (API)', () => {
  let w: CrmWorld;
  const ids = (res: Response) => data<{ id: string }[]>(res).map((r) => r.id);
  const meta = (res: Response) => (res.body as { meta: CursorPageMeta }).meta;
  const timeline = async (leadId: string, person: Person = 'owner') =>
    data<LeadActivityDto[]>(await w.as(person).get(`/crm/leads/${leadId}/activities`));
  const log = (person: Person, leadId: string, body: object) =>
    w.as(person).send('post', `/crm/leads/${leadId}/activities`, body);
  const followUp = (person: Person, leadId: string, body: object) =>
    w.as(person).send('post', `/crm/leads/${leadId}/follow-ups`, body);
  const visit = (person: Person, leadId: string, body: object) =>
    w.as(person).send('post', `/crm/leads/${leadId}/site-visits`, body);
  const convert = (person: Person, leadId: string, body: object) =>
    w.as(person).send('post', `/crm/leads/${leadId}/convert`, body);

  /** Every page of a cursor-paginated list, one row at a time. */
  async function allPages(person: Person, path: string): Promise<string[]> {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 50; i++) {
      const sep = path.includes('?') ? '&' : '?';
      const res = await w
        .as(person)
        .get(`${path}${sep}pageSize=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(res.status).toBe(200);
      seen.push(...ids(res));
      cursor = meta(res).nextCursor;
      if (!cursor) break;
    }
    return seen;
  }

  beforeAll(async () => {
    w = await createCrmWorld();
  }, 120_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('timeline', () => {
    it('the first contact logged on a NEW lead moves it to CONTACTED; notes do not', async () => {
      const lead = await createLead(w, 'exec1', { projectId: w.projects.p1 });
      const note = await log('exec1', lead.id, { type: 'NOTE', body: 'Prefers evening calls' });
      expect(note.status).toBe(201);
      expect(data<LeadActivityDto>(note)).toMatchObject({
        type: 'NOTE',
        body: 'Prefers evening calls',
        canDelete: true,
        createdBy: { id: w.members.exec1, name: w.names.exec1 },
      });
      expect((await getLead(w, lead.id)).status).toBe('NEW');

      const call = await log('exec1', lead.id, {
        type: 'CALL',
        body: 'Discussed 2BHK options',
        occurredAt: new Date(Date.now() - 2 * HOUR).toISOString(),
      });
      expect(call.status).toBe(201);
      const after = await getLead(w, lead.id);
      expect(after).toMatchObject({ status: 'CONTACTED', version: 2 });
      const entries = await timeline(lead.id);
      expect(entries.map((e) => e.type)).toEqual(['STATUS_CHANGE', 'NOTE', 'CALL']);
      expect(entries[0]?.body).toBe('New → Contacted');
      expect(after.lastActivityAt).toBe(entries[0]?.occurredAt);
      const audit = (await auditFor(w, lead.id)).find((a) => a.action === 'lead.status_changed');
      expect(audit).toMatchObject({
        before: { status: 'NEW' },
        after: { status: 'CONTACTED', trigger: 'Call logged' },
      });

      await log('exec1', lead.id, { type: 'WHATSAPP', body: 'Sent the brochure' });
      expect((await getLead(w, lead.id)).status).toBe('CONTACTED');
      const future = await log('exec1', lead.id, {
        type: 'CALL',
        body: 'Not yet',
        occurredAt: inHours(2),
      });
      expect(future.status).toBe(422);
      const system = await log('exec1', lead.id, { type: 'STATUS_CHANGE', body: 'Forged' });
      expect(system.status).toBe(422);
    });

    it('lists newest first with an opaque cursor', async () => {
      const lead = await createLead(w, 'exec1');
      for (let i = 1; i <= 5; i++) {
        const res = await log('exec1', lead.id, {
          type: 'NOTE',
          body: `Note ${i}`,
          occurredAt: new Date(Date.now() - (10 - i) * HOUR).toISOString(),
        });
        expect(res.status).toBe(201);
      }
      const first = await w.as('exec1').get(`/crm/leads/${lead.id}/activities?pageSize=2`);
      expect(data<LeadActivityDto[]>(first).map((e) => e.body)).toEqual(['Note 5', 'Note 4']);
      const second = await w
        .as('exec1')
        .get(`/crm/leads/${lead.id}/activities?pageSize=2&cursor=${meta(first).nextCursor}`);
      expect(data<LeadActivityDto[]>(second).map((e) => e.body)).toEqual(['Note 3', 'Note 2']);
      const bad = await w.as('exec1').get(`/crm/leads/${lead.id}/activities?cursor=garbage`);
      expect(bad.status).toBe(422);
      expect(errorFields(bad)).toEqual(['cursor']);
    });

    it('authors may delete their own manual entries for 24 hours; system entries stay', async () => {
      const lead = await createLead(w, 'exec1', { projectId: w.projects.p1 });
      const own = data<LeadActivityDto>(
        await log('exec1', lead.id, { type: 'NOTE', body: 'Typo note' }),
      );
      const managers = data<LeadActivityDto>(
        await log('manager', lead.id, { type: 'NOTE', body: 'Manager note' }),
      );
      await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/status`, { status: 'QUALIFIED', version: 1 });
      const oldId = uuidv7();
      await w.db((tx) =>
        tx.leadActivity.create({
          data: {
            id: oldId,
            organizationId: w.orgId,
            leadId: lead.id,
            type: 'NOTE',
            body: 'Old note',
            occurredAt: new Date(Date.now() - 26 * HOUR),
            createdAt: new Date(Date.now() - 25 * HOUR),
            createdByMemberId: w.members.exec1,
          },
          select: { id: true },
        }),
      );

      const entries = await timeline(lead.id, 'exec1');
      expect(Object.fromEntries(entries.map((e) => [e.body, e.canDelete]))).toEqual({
        'Typo note': true,
        'Manager note': false,
        'New → Qualified': false,
        'Old note': false,
      });

      const path = (id: string) => `/crm/leads/${lead.id}/activities/${id}`;
      const statusEntry = entries.find((e) => e.type === 'STATUS_CHANGE');
      expect((await w.as('manager').send('delete', path(own.id))).status).toBe(403); // not the author
      expect((await w.as('exec1').send('delete', path(managers.id))).status).toBe(403);
      const sys = await w.as('exec1').send('delete', path(statusEntry?.id ?? ''));
      expect(sys.status).toBe(422);
      expect(errorCode(sys)).toBe('INVALID_STATE');
      const old = await w.as('exec1').send('delete', path(oldId));
      expect(old.status).toBe(422);
      expect((await w.as('exec2').send('delete', path(own.id))).status).toBe(404); // cannot see the lead
      expect((await w.as('reader').send('delete', path(own.id))).status).toBe(403); // cannot edit

      expect((await w.as('exec1').send('delete', path(own.id))).status).toBe(204);
      expect((await w.as('exec1').send('delete', path(own.id))).status).toBe(404);
      const audit = (await auditFor(w, lead.id)).filter(
        (a) => a.action === 'lead_activity.deleted',
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]?.before).toMatchObject({ type: 'Note' });
      expect(JSON.stringify(audit)).not.toContain('Typo');

      // An entry of another lead cannot be deleted through this lead's URL.
      const other = await createLead(w, 'exec1');
      const foreignEntry = data<LeadActivityDto>(
        await log('exec1', other.id, { type: 'NOTE', body: 'Elsewhere' }),
      );
      expect((await w.as('exec1').send('delete', path(foreignEntry.id))).status).toBe(404);
    });

    it('lastActivityAt follows the newest remaining entry after a deletion', async () => {
      const lead = await createLead(w, 'exec1');
      expect(lead.lastActivityAt).toBeNull();
      const older = data<LeadActivityDto>(
        await log('exec1', lead.id, {
          type: 'NOTE',
          body: 'Older',
          occurredAt: new Date(Date.now() - 3 * HOUR).toISOString(),
        }),
      );
      const newer = data<LeadActivityDto>(
        await log('exec1', lead.id, { type: 'NOTE', body: 'Newer' }),
      );
      expect((await getLead(w, lead.id)).lastActivityAt).toBe(newer.occurredAt);
      const path = (id: string) => `/crm/leads/${lead.id}/activities/${id}`;
      await w.as('exec1').send('delete', path(newer.id));
      expect((await getLead(w, lead.id)).lastActivityAt).toBe(older.occurredAt);
      await w.as('exec1').send('delete', path(older.id));
      expect((await getLead(w, lead.id)).lastActivityAt).toBeNull();
    });
  });

  describe('follow-ups', () => {
    it('keep nextFollowUpAt on the earliest PENDING follow-up through their lifecycle', async () => {
      const lead = await createLead(w, 'exec1', { projectId: w.projects.p1 });
      const later = data<FollowUpDto>(
        await followUp('exec1', lead.id, { dueAt: inHours(48), note: 'Send the price list' }),
      );
      expect(later).toMatchObject({
        status: 'PENDING',
        note: 'Send the price list',
        assignedTo: { id: w.members.exec1, name: w.names.exec1 },
        createdBy: { id: w.members.exec1 },
        completedBy: null,
        lead: { id: lead.id, status: 'NEW', fullName: lead.fullName, projectId: w.projects.p1 },
      });
      expect((await getLead(w, lead.id)).nextFollowUpAt).toBe(later.dueAt);
      const sooner = data<FollowUpDto>(await followUp('exec1', lead.id, { dueAt: inHours(3) }));
      expect((await getLead(w, lead.id)).nextFollowUpAt).toBe(sooner.dueAt);

      const done = await w.as('exec1').send('post', `/crm/follow-ups/${sooner.id}/complete`, {
        status: 'DONE',
        outcome: 'Interested, wants a visit',
      });
      expect(done.status).toBe(200);
      expect(data<FollowUpDto>(done)).toMatchObject({
        status: 'DONE',
        outcome: 'Interested, wants a visit',
        completedBy: { id: w.members.exec1 },
      });
      expect(data<FollowUpDto>(done).completedAt).not.toBeNull();
      expect((await getLead(w, lead.id)).nextFollowUpAt).toBe(later.dueAt);
      const again = await w
        .as('exec1')
        .send('post', `/crm/follow-ups/${sooner.id}/complete`, { status: 'CANCELLED' });
      expect(again.status).toBe(422);
      expect(errorCode(again)).toBe('INVALID_STATE');

      await w
        .as('exec1')
        .send('post', `/crm/follow-ups/${later.id}/complete`, { status: 'CANCELLED' });
      expect((await getLead(w, lead.id)).nextFollowUpAt).toBeNull();

      const bodies = (await timeline(lead.id))
        .filter((e) => e.type === 'FOLLOW_UP')
        .map((e) => e.body);
      expect(bodies).toEqual([
        'Follow-up cancelled',
        'Follow-up done: Interested, wants a visit',
        expect.stringContaining(`assigned to ${w.names.exec1}`),
        expect.stringContaining('· Send the price list'),
      ]);
      // The lead's panel: pending first, then closed ones, most recently closed first.
      const panel = data<FollowUpDto[]>(
        await w.as('exec1').get(`/crm/leads/${lead.id}/follow-ups`),
      );
      expect(panel.map((f) => f.id)).toEqual([later.id, sooner.id]);
      // Unknown / other organizations' follow-ups.
      expect(
        (
          await w
            .as('exec1')
            .send('post', `/crm/follow-ups/${uuidv7()}/complete`, { status: 'DONE' })
        ).status,
      ).toBe(404);
      expect(
        (
          await w
            .as('otherOwner')
            .send('post', `/crm/follow-ups/${later.id}/complete`, { status: 'DONE' })
        ).status,
      ).toBe(404);
    });

    it('go to the lead owner by default; giving one to someone else needs crm.lead.assign', async () => {
      const lead = await createLead(w, 'manager', {
        projectId: w.projects.p1,
        assignedMemberId: w.members.exec1,
      });
      const byDefault = await followUp('manager', lead.id, { dueAt: inHours(5) });
      expect(data<FollowUpDto>(byDefault).assignedTo.id).toBe(w.members.exec1);

      const denied = await followUp('exec1', lead.id, {
        dueAt: inHours(5),
        assignedMemberId: w.members.exec2,
      });
      expect(denied.status).toBe(403);
      // exec2 cannot see this lead, so they cannot be given its follow-up.
      const invisible = await followUp('manager', lead.id, {
        dueAt: inHours(5),
        assignedMemberId: w.members.exec2,
      });
      expect(invisible.status).toBe(422);
      expect(errorFields(invisible)).toEqual(['assignedMemberId']);
      const toSelf = await followUp('manager', lead.id, {
        dueAt: inHours(6),
        assignedMemberId: w.members.manager,
      });
      expect(data<FollowUpDto>(toSelf).assignedTo.id).toBe(w.members.manager);

      // Someone without edit rights on the lead cannot close its follow-ups.
      const fu = data<FollowUpDto>(byDefault).id;
      expect(
        (await w.as('reader').send('post', `/crm/follow-ups/${fu}/complete`, { status: 'DONE' }))
          .status,
      ).toBe(403);
      expect(
        (await w.as('exec2').send('post', `/crm/follow-ups/${fu}/complete`, { status: 'DONE' }))
          .status,
      ).toBe(404);
    });

    it('lists mine / all, with overdue, today and upcoming in the ORGANIZATION time zone', async () => {
      const lead = await createLead(w, 'exec2', {
        fullName: 'Due Buckets',
        projectId: w.projects.p2,
      });
      const bounds = zonedDayBounds(new Date(), ORG_ZONE);
      const make = async (dueAt: Date) => {
        const res = await followUp('exec2', lead.id, { dueAt: dueAt.toISOString() });
        expect(res.status).toBe(201);
        return data<FollowUpDto>(res).id;
      };
      const overdue = await make(new Date(bounds.startOfToday.getTime() - HOUR));
      const today = await make(todayInOrgButNotInUtc());
      const upcoming = await make(new Date(bounds.startOfTomorrow.getTime() + HOUR));
      const ours = [overdue, today, upcoming];
      const list = async (person: Person, qs: string) =>
        ids(await w.as(person).get(`/crm/follow-ups?pageSize=100&${qs}`)).filter((id) =>
          ours.includes(id),
        );

      expect(await list('exec2', 'due=overdue')).toEqual([overdue]);
      expect(await list('exec2', 'due=today')).toEqual([today]);
      expect(await list('exec2', 'due=upcoming')).toEqual([upcoming]);
      expect(await list('exec2', '')).toEqual([overdue, today, upcoming]); // soonest first
      expect(await list('manager', 'scope=mine')).toEqual([]);
      expect(await list('manager', 'scope=all')).toEqual([overdue, today, upcoming]);
      expect(await list('exec1', 'scope=all')).toEqual([]); // cannot see exec2's lead

      const leads = async (filter: string) =>
        ids(await w.as('exec2').get(`/crm/leads?followUp=${filter}&pageSize=100`));
      expect(await leads('overdue')).toContain(lead.id);
      expect(await leads('today')).not.toContain(lead.id);
      await w.as('exec2').send('post', `/crm/follow-ups/${overdue}/complete`, { status: 'DONE' });
      expect(await leads('today')).toContain(lead.id);
      expect(await leads('overdue')).not.toContain(lead.id);
      expect(await leads('none')).not.toContain(lead.id);
      expect(await list('exec2', 'status=DONE')).toEqual([overdue]);

      // The opaque cursor walks the same list page by page.
      const full = ids(await w.as('exec2').get('/crm/follow-ups?pageSize=100'));
      expect(await allPages('exec2', '/crm/follow-ups')).toEqual(full);
      expect((await w.as('exec2').get('/crm/follow-ups?cursor=garbage')).status).toBe(422);
    });
  });

  describe('site visits', () => {
    it('scheduling moves an early lead to SITE_VISIT_SCHEDULED, with timeline and audit', async () => {
      const lead = await createLead(w, 'exec1', { projectId: w.projects.p1 });
      const res = await visit('exec1', lead.id, {
        projectId: w.projects.p1,
        scheduledAt: inHours(26),
      });
      expect(res.status).toBe(201);
      const created = data<SiteVisitDto>(res);
      expect(created).toMatchObject({
        status: 'SCHEDULED',
        lead: { id: lead.id, fullName: lead.fullName, projectId: w.projects.p1 },
        project: { id: w.projects.p1, code: 'SKY', name: 'Project SKY' },
        conductedBy: { id: w.members.exec1, name: w.names.exec1 },
        createdBy: { id: w.members.exec1 },
        completedAt: null,
        version: 1,
      });
      expect(await getLead(w, lead.id)).toMatchObject({
        status: 'SITE_VISIT_SCHEDULED',
        version: 2,
      });
      const entries = await timeline(lead.id);
      expect(entries.slice(0, 2).map((e) => e.type)).toEqual(['STATUS_CHANGE', 'SITE_VISIT']);
      expect(entries[0]?.body).toBe('New → Site visit scheduled');
      expect(entries[1]?.body).toMatch(
        new RegExp(`^Site visit to Project SKY scheduled for .+ · conducted by ${w.names.exec1}$`),
      );
      const audit = await auditFor(w, created.id);
      expect(audit).toEqual([
        expect.objectContaining({
          action: 'site_visit.scheduled',
          after: expect.objectContaining({ project: 'Project SKY', conductedBy: w.names.exec1 }),
        }),
      ]);
      const listed = data<SiteVisitDto[]>(
        await w.as('exec1').get(`/crm/leads/${lead.id}/site-visits`),
      );
      expect(listed.map((v) => v.id)).toEqual([created.id]);
    });

    it('a lead further along keeps its status; project and conductor rules apply', async () => {
      const lead = await createLead(w, 'exec1', { projectId: w.projects.p1 });
      await w
        .as('exec1')
        .send('post', `/crm/leads/${lead.id}/status`, { status: 'NEGOTIATION', version: 1 });
      const ok = await visit('exec1', lead.id, {
        projectId: w.projects.p2,
        scheduledAt: inHours(30),
        conductedByMemberId: w.members.exec2,
      });
      expect(ok.status).toBe(201);
      expect(data<SiteVisitDto>(ok).conductedBy?.id).toBe(w.members.exec2);
      // The visit goes to PARK, but permissions follow the LEAD's project (SKY).
      expect(data<SiteVisitDto>(ok)).toMatchObject({
        project: { id: w.projects.p2 },
        lead: { projectId: w.projects.p1 },
      });
      expect((await getLead(w, lead.id)).status).toBe('NEGOTIATION');

      const refused: [object, number, string?][] = [
        [{ projectId: w.projects.archived }, 422, 'INVALID_STATE'],
        [{ projectId: w.projects.foreign }, 404],
        [{ projectId: w.projects.p1, conductedByMemberId: w.members.suspended }, 422],
        [{ projectId: w.projects.p1, conductedByMemberId: uuidv7() }, 422],
      ];
      for (const [body, status, code] of refused) {
        const res = await visit('exec1', lead.id, { scheduledAt: inHours(30), ...body });
        expect(res.status, JSON.stringify(body)).toBe(status);
        if (code) expect(errorCode(res)).toBe(code);
      }
      // Sunil (CRM only in SKY) cannot plan visits to PARK, even for his own lead.
      const scopedLead = await createLead(w, 'scoped', { projectId: w.projects.p1 });
      const park = await visit('scoped', scopedLead.id, {
        projectId: w.projects.p2,
        scheduledAt: inHours(30),
      });
      expect(park.status).toBe(404);
      const sky = await visit('scoped', scopedLead.id, {
        projectId: w.projects.p1,
        scheduledAt: inHours(30),
      });
      expect(sky.status).toBe(201);
      const reader = await visit('reader', lead.id, {
        projectId: w.projects.p1,
        scheduledAt: inHours(30),
      });
      expect(reader.status).toBe(403);
    });

    it('completing moves the lead to SITE_VISIT_DONE; recorded visits keep status and time', async () => {
      const lead = await createLead(w, 'exec1', { projectId: w.projects.p1 });
      const created = data<SiteVisitDto>(
        await visit('exec1', lead.id, { projectId: w.projects.p1, scheduledAt: inHours(26) }),
      );
      const path = `/crm/site-visits/${created.id}`;
      const newTime = inHours(50);
      const moved = await w
        .as('exec1')
        .send('put', path, { status: 'SCHEDULED', scheduledAt: newTime, version: 1 });
      expect(moved.status).toBe(200);
      expect(data<SiteVisitDto>(moved)).toMatchObject({
        scheduledAt: new Date(newTime).toISOString(),
        version: 2,
      });
      const stale = await w.as('exec1').send('put', path, { status: 'COMPLETED', version: 1 });
      expect(stale.status).toBe(409);
      expect(errorCode(stale)).toBe('VERSION_CONFLICT');

      const feedback = 'Liked the east-facing units';
      const done = await w
        .as('exec1')
        .send('put', path, { status: 'COMPLETED', feedback, version: 2 });
      expect(done.status).toBe(200);
      expect(data<SiteVisitDto>(done)).toMatchObject({ status: 'COMPLETED', feedback, version: 3 });
      expect(data<SiteVisitDto>(done).completedAt).not.toBeNull();
      expect(await getLead(w, lead.id)).toMatchObject({ status: 'SITE_VISIT_DONE' });

      const cancel = await w
        .as('exec1')
        .send('put', path, { status: 'CANCELLED', feedback, version: 3 });
      expect(cancel.status).toBe(422);
      expect(errorCode(cancel)).toBe('INVALID_STATE');
      const reschedule = await w.as('exec1').send('put', path, {
        status: 'COMPLETED',
        scheduledAt: inHours(70),
        feedback,
        version: 3,
      });
      expect(reschedule.status).toBe(422);
      const moreFeedback = await w.as('exec1').send('put', path, {
        status: 'COMPLETED',
        feedback: 'Will decide next week',
        version: 3,
      });
      expect(moreFeedback.status).toBe(200);
      expect(data<SiteVisitDto>(moreFeedback)).toMatchObject({
        feedback: 'Will decide next week',
        version: 4,
      });

      const bodies = (await timeline(lead.id)).map((e) => e.body);
      expect(bodies).toEqual(
        expect.arrayContaining([
          'Site visit scheduled → Site visit done',
          `Site visit to Project SKY completed: ${feedback}`,
          expect.stringContaining('Site visit to Project SKY rescheduled to'),
        ]),
      );
      const updates = (await auditFor(w, created.id)).filter(
        (a) => a.action === 'site_visit.updated',
      );
      expect(updates).toHaveLength(3);
      expect(updates[1]).toMatchObject({
        before: { status: 'SCHEDULED', feedback: null },
        after: { status: 'COMPLETED', feedback: '(new value)' },
      });
      expect(JSON.stringify(updates)).not.toContain('east-facing');
      const leadAudit = (await auditFor(w, lead.id)).filter(
        (a) => a.action === 'lead.status_changed',
      );
      expect(leadAudit.map((a) => a.after?.['status'])).toEqual([
        'SITE_VISIT_SCHEDULED',
        'SITE_VISIT_DONE',
      ]);
    });

    it('lists upcoming visits on visible leads, soonest first', async () => {
      const lead = await createLead(w, 'exec2', { projectId: w.projects.p2 });
      const at = async (scheduledAt: string) =>
        data<SiteVisitDto>(await visit('exec2', lead.id, { projectId: w.projects.p2, scheduledAt }))
          .id;
      const later = await at(inHours(30));
      const sooner = await at(inHours(6));
      const past = await at(new Date(Date.now() - 3 * 24 * HOUR).toISOString());
      const ours = [later, sooner, past];
      const list = async (person: Person, qs: string) =>
        ids(await w.as(person).get(`/crm/site-visits?pageSize=100&${qs}`)).filter((id) =>
          ours.includes(id),
        );
      expect(await list('exec2', '')).toEqual([past, sooner, later]);
      expect(await list('exec2', 'upcoming=true&status=SCHEDULED')).toEqual([sooner, later]);
      expect(await list('exec2', `projectId=${w.projects.p1}`)).toEqual([]);
      expect(await list('exec1', '')).toEqual([]);
      expect(await list('manager', 'upcoming=true')).toEqual([sooner, later]);
      const full = ids(await w.as('exec2').get('/crm/site-visits?pageSize=100'));
      expect(await allPages('exec2', '/crm/site-visits')).toEqual(full);
    });
  });

  describe('conversion to a customer', () => {
    it('creates a NEW customer once; timeline and audit; the status is unchanged', async () => {
      const lead = await createLead(w, 'exec1', {
        fullName: 'Kiran Desai',
        email: 'kiran@desai.test',
        projectId: w.projects.p1,
      });
      const res = await convert('exec1', lead.id, {
        mode: 'new',
        customer: {
          fullName: 'Kiran Desai',
          phone: lead.phone,
          email: 'kiran@desai.test',
          city: 'Surat',
        },
        version: 1,
      });
      expect(res.status).toBe(200);
      const converted = data<LeadDto>(res);
      expect(converted).toMatchObject({
        status: 'NEW',
        version: 2,
        customer: { fullName: 'Kiran Desai', customerCode: expect.stringMatching(/^CUS-\d{5}$/) },
      });
      expect(converted.convertedAt).not.toBeNull();
      const code = converted.customer?.customerCode ?? '';
      expect((await timeline(lead.id))[0]).toMatchObject({
        type: 'CONVERSION',
        body: `Converted to new customer ${code} · Kiran Desai`,
      });
      const audit = (await auditFor(w, lead.id)).find((a) => a.action === 'lead.converted');
      expect(audit?.after).toEqual({ customer: `${code} Kiran Desai`, mode: 'new customer' });
      const customerAudit = await auditFor(w, converted.customer?.id ?? '');
      expect(customerAudit[0]).toMatchObject({
        action: 'customer.created',
        after: expect.objectContaining({ fromLeadId: lead.id }),
      });

      const again = await convert('exec1', lead.id, {
        mode: 'new',
        customer: { fullName: 'Kiran Desai', phone: lead.phone },
        version: 2,
      });
      expect(again.status).toBe(422);
      expect(errorCode(again)).toBe('INVALID_STATE');
    });

    it('links an EXISTING customer; archived and foreign customers are refused', async () => {
      const first = await createLead(w, 'exec1', { fullName: 'Nisha Patel' });
      const customer = data<LeadDto>(
        await convert('exec1', first.id, {
          mode: 'new',
          customer: { fullName: 'Nisha Patel', phone: first.phone },
          version: 1,
        }),
      ).customer;
      expect(customer).not.toBeNull();
      const lead = await createLead(w, 'exec1', { fullName: 'Nisha Patel (again)' });
      const stale = await convert('exec1', lead.id, {
        mode: 'existing',
        customerId: customer?.id,
        version: 7,
      });
      expect(stale.status).toBe(409);
      const linked = await convert('exec1', lead.id, {
        mode: 'existing',
        customerId: customer?.id,
        version: 1,
      });
      expect(linked.status).toBe(200);
      expect(data<LeadDto>(linked).customer).toEqual(customer);
      expect((await timeline(lead.id))[0]?.body).toBe(
        `Linked to existing customer ${customer?.customerCode} · Nisha Patel`,
      );

      const another = await createLead(w, 'exec1');
      const unknown = await convert('exec1', another.id, {
        mode: 'existing',
        customerId: uuidv7(),
        version: 1,
      });
      expect(unknown.status).toBe(404);
      // A customer of the other organization is invisible here (RLS) → 404.
      const foreignLead = data<LeadDto>(
        await w
          .as('otherOwner')
          .send('post', '/crm/leads', { fullName: 'Far Away', phone: first.phone }),
      );
      const foreignCustomer = data<LeadDto>(
        await w.as('otherOwner').send('post', `/crm/leads/${foreignLead.id}/convert`, {
          mode: 'new',
          customer: { fullName: 'Far Away', phone: first.phone },
          version: 1,
        }),
      ).customer;
      const foreign = await convert('exec1', another.id, {
        mode: 'existing',
        customerId: foreignCustomer?.id,
        version: 1,
      });
      expect(foreign.status).toBe(404);
      await w.db((tx) =>
        tx.customer.update({
          where: { id: customer?.id },
          data: { archivedAt: new Date() },
          select: { id: true },
        }),
      );
      const archived = await convert('exec1', another.id, {
        mode: 'existing',
        customerId: customer?.id,
        version: 1,
      });
      expect(archived.status).toBe(422);
      expect(errorCode(archived)).toBe('INVALID_STATE');
    });

    it('needs crm.lead.edit plus customer.create (new) or customer.view (existing)', async () => {
      const lead = await createLead(w, 'manager', { fullName: 'Permission Lead' });
      const asNew = {
        mode: 'new',
        customer: { fullName: 'Permission Lead', phone: lead.phone },
        version: 1,
      };
      const asExisting = { mode: 'existing', customerId: uuidv7(), version: 1 };
      expect((await convert('editor', lead.id, asNew)).status).toBe(403);
      expect((await convert('editor', lead.id, asExisting)).status).toBe(403);
      expect((await convert('reader', lead.id, asNew)).status).toBe(403);
      expect((await convert('exec2', lead.id, asNew)).status).toBe(404); // cannot see it
      expect((await getLead(w, lead.id)).customer).toBeNull();
    });
  });

  describe('concurrent changes to one lead (row lock)', () => {
    it('parallel follow-ups still leave nextFollowUpAt on the earliest one', async () => {
      const lead = await createLead(w, 'exec1');
      const results = await Promise.all(
        [40, 7, 25, 13].map((h) => followUp('exec1', lead.id, { dueAt: inHours(h) })),
      );
      expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
      const earliest = results.map((r) => data<FollowUpDto>(r).dueAt).sort()[0];
      expect((await getLead(w, lead.id)).nextFollowUpAt).toBe(earliest);
    });

    it('parallel conversions create exactly one customer', async () => {
      const lead = await createLead(w, 'exec1', { fullName: 'Race Convert' });
      const body = {
        mode: 'new',
        customer: { fullName: 'Race Convert', phone: lead.phone },
        version: 1,
      };
      const results = await Promise.all([1, 2, 3].map(() => convert('exec1', lead.id, body)));
      const statuses = results.map((r) => r.status).sort();
      expect(statuses[0]).toBe(200);
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.every((s) => [200, 409, 422].includes(s))).toBe(true);
      const created = await w.db((tx) =>
        tx.auditLog.count({
          where: {
            organizationId: w.orgId,
            action: 'customer.created',
            after: { path: ['fromLeadId'], equals: lead.id },
          },
        }),
      );
      expect(created).toBe(1);
    });

    it('parallel status changes with the same version: one wins, the rest conflict', async () => {
      const lead = await createLead(w, 'exec1');
      const results = await Promise.all(
        (['CONTACTED', 'QUALIFIED', 'NEGOTIATION'] as const).map((status) =>
          w.as('exec1').send('post', `/crm/leads/${lead.id}/status`, { status, version: 1 }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      const after = await getLead(w, lead.id);
      expect(after.version).toBe(2);
      const changes = (await timeline(lead.id)).filter((e) => e.type === 'STATUS_CHANGE');
      expect(changes).toHaveLength(1);
    });
  });

  describe('pipeline summary', () => {
    it('counts only the leads you can see, with follow-ups and visits by org-time "today"', async () => {
      const summary = async (person: Person, qs = '') =>
        data<LeadSummaryDto>(await w.as(person).get(`/crm/leads/summary${qs}`));
      const before = await summary('exec2');
      const managerBefore = await summary('manager');
      const skyBefore = await summary('manager', `?projectId=${w.projects.p1}`);

      // Lead A: overdue AND today follow-ups → counted once, as overdue (its NEXT one).
      // Lead B: only a follow-up today → counted as today.
      const leadA = await createLead(w, 'exec2', { projectId: w.projects.p2 });
      const leadB = await createLead(w, 'exec2', { projectId: w.projects.p2 });
      const bounds = zonedDayBounds(new Date(), ORG_ZONE);
      const today = todayInOrgButNotInUtc().toISOString();
      await followUp('exec2', leadA.id, { dueAt: today });
      await followUp('exec2', leadA.id, {
        dueAt: new Date(bounds.startOfToday.getTime() - 2 * HOUR).toISOString(),
      });
      await followUp('exec2', leadB.id, { dueAt: today });
      await visit('exec2', leadA.id, { projectId: w.projects.p2, scheduledAt: inHours(30) });
      const pool = await createLead(w, 'manager');
      await w
        .as('manager')
        .send('post', `/crm/leads/${pool.id}/assign`, { memberId: null, version: 1 });

      const after = await summary('exec2');
      expect(after.byStatus.SITE_VISIT_SCHEDULED).toBe(before.byStatus.SITE_VISIT_SCHEDULED + 1);
      expect(after.byStatus.NEW).toBe(before.byStatus.NEW + 1);
      expect(after.overdueFollowUps).toBe(before.overdueFollowUps + 1);
      expect(after.todayFollowUps).toBe(before.todayFollowUps + 1);
      expect(after.upcomingSiteVisits).toBe(before.upcomingSiteVisits + 1);
      expect(after.unassigned).toBe(before.unassigned); // the manager's pool lead is invisible
      // The cards count exactly the leads the matching list filter shows.
      const count = async (filter: string) =>
        ids(await w.as('exec2').get(`/crm/leads?followUp=${filter}&pageSize=100`)).length;
      expect(after.overdueFollowUps).toBe(await count('overdue'));
      expect(after.todayFollowUps).toBe(await count('today'));

      const managerAfter = await summary('manager');
      expect(managerAfter.unassigned).toBe(managerBefore.unassigned + 1);
      expect(managerAfter.byStatus.NEW).toBe(managerBefore.byStatus.NEW + 2); // lead B + pool
      expect(managerAfter.byStatus.SITE_VISIT_SCHEDULED).toBe(
        managerBefore.byStatus.SITE_VISIT_SCHEDULED + 1,
      );
      const skyAfter = await summary('manager', `?projectId=${w.projects.p1}`);
      expect(skyAfter).toEqual(skyBefore); // everything above happened outside SKY
      expect(Object.keys(after.byStatus)).toHaveLength(8);
    });
  });
});
