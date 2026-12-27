import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PaymentPlanDto, PermissionKey, RoleDto } from '@buildora/shared';
import { addMember, createUser, disconnectTestClients } from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';
import { auditFor, data, errorCode, errorFields } from '../../crm/__tests__/crm-world.js';
import { createBookingWorld, STANDARD_PLAN, type BookingWorld } from './booking-world.js';

/** Phase 6.3: payment plan templates. */
describe.skipIf(!hasTestDatabase)('payment plans (API)', () => {
  let w: BookingWorld;
  const extra: Record<string, string> = {};

  async function memberWith(key: string, permissions: PermissionKey[], projectId?: string) {
    const user = await createUser(`Plan ${key}`);
    const memberId = await addMember(w.orgId, w.users.owner, user.id, []);
    const role = await w.as('owner').send('post', '/roles', { name: `P ${key}`, permissions });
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
  const asX = (key: string) => {
    (w.users as Record<string, string>)[`x-${key}`] = extra[key] ?? '';
    return w.as(`x-${key}` as never);
  };

  beforeAll(async () => {
    w = await createBookingWorld();
    await memberWith('skyPlanner', ['payment_plan.manage', 'project.view'], w.projects.p1);
  }, 180_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('creates a plan with ordered instalments and audits it', async () => {
    const plan = data<PaymentPlanDto>(await w.as('owner').get(`/payment-plans/${w.planId}`));
    expect(plan).toMatchObject({
      name: 'Standard 10-40-50',
      project: null,
      isActive: true,
      version: 1,
    });
    expect(plan.milestones.map((m) => [m.label, m.percentage, m.trigger, m.daysAfter])).toEqual([
      ['Booking amount', '10', 'ON_BOOKING', null],
      ['Within 30 days', '40', 'DAYS_AFTER_BOOKING', 30],
      ['On possession', '50', 'ON_STAGE', null],
    ]);
    const audit = await auditFor(w, w.planId);
    expect(audit.map((a) => a.action)).toEqual(['payment_plan.created']);
  });

  it('instalments must add up to exactly 100% (4 decimals)', async () => {
    const bad = await w.as('owner').send('post', '/payment-plans', {
      name: 'Broken',
      milestones: [
        { label: 'A', percentage: '33.3333', trigger: 'ON_BOOKING' },
        { label: 'B', percentage: '33.3333', trigger: 'ON_STAGE' },
        { label: 'C', percentage: '33.3333', trigger: 'ON_STAGE' },
      ],
    });
    expect(bad.status).toBe(422);
    expect(errorFields(bad)).toContain('milestones');
    const ok = await w.as('owner').send('post', '/payment-plans', {
      name: 'Thirds',
      milestones: [
        { label: 'A', percentage: '33.3333', trigger: 'ON_BOOKING' },
        { label: 'B', percentage: '33.3333', trigger: 'ON_STAGE' },
        { label: 'C', percentage: '33.3334', trigger: 'ON_STAGE' },
      ],
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    // Days are required for time-linked instalments.
    const noDays = await w.as('owner').send('post', '/payment-plans', {
      name: 'No days',
      milestones: [{ label: 'A', percentage: '100', trigger: 'DAYS_AFTER_BOOKING' }],
    });
    expect(noDays.status).toBe(422);
  });

  it('names are unique ignoring case', async () => {
    const res = await w.as('owner').send('post', '/payment-plans', {
      name: 'STANDARD 10-40-50',
      milestones: STANDARD_PLAN,
    });
    expect(res.status).toBe(422);
    expect(errorFields(res)).toContain('name');
  });

  it('updates with optimistic locking; replaced instalments; stale version conflicts', async () => {
    const created = data<PaymentPlanDto>(
      await w
        .as('owner')
        .send('post', '/payment-plans', { name: 'Editable', milestones: STANDARD_PLAN }),
    );
    const res = await w.as('owner').send('put', `/payment-plans/${created.id}`, {
      name: 'Edited',
      milestones: [{ label: 'Full', percentage: '100', trigger: 'ON_BOOKING' }],
      isActive: false,
      version: created.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(data<PaymentPlanDto>(res)).toMatchObject({
      name: 'Edited',
      isActive: false,
      version: 2,
    });
    expect(data<PaymentPlanDto>(res).milestones).toHaveLength(1);
    const stale = await w.as('owner').send('put', `/payment-plans/${created.id}`, {
      name: 'Again',
      milestones: STANDARD_PLAN,
      version: created.version,
    });
    expect(stale.status).toBe(409);
    expect(errorCode(stale)).toBe('VERSION_CONFLICT');
    // Inactive plans are hidden unless asked for.
    const active = data<PaymentPlanDto[]>(await w.as('owner').get('/payment-plans'));
    expect(active.some((p) => p.id === created.id)).toBe(false);
    const all = data<PaymentPlanDto[]>(
      await w.as('owner').get('/payment-plans?includeInactive=true'),
    );
    expect(all.some((p) => p.id === created.id)).toBe(true);
    expect((await auditFor(w, created.id)).map((a) => a.action)).toEqual([
      'payment_plan.created',
      'payment_plan.updated',
    ]);
  });

  it('project-scoped managers manage plans of their project only', async () => {
    const own = await asX('skyPlanner').send('post', '/payment-plans', {
      name: 'Sky special',
      projectId: w.projects.p1,
      milestones: STANDARD_PLAN,
    });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    const orgWide = await asX('skyPlanner').send('post', '/payment-plans', {
      name: 'Everywhere',
      milestones: STANDARD_PLAN,
    });
    expect(orgWide.status).toBe(403);
    const otherProject = await asX('skyPlanner').send('post', '/payment-plans', {
      name: 'Park special',
      projectId: w.projects.p2,
      milestones: STANDARD_PLAN,
    });
    expect(otherProject.status).toBe(404);
    const parkPlan = data<PaymentPlanDto>(
      await w.as('owner').send('post', '/payment-plans', {
        name: 'Park plan',
        projectId: w.projects.p2,
        milestones: STANDARD_PLAN,
      }),
    );
    // Lists: organization-wide plans and SKY plans, never PARK plans.
    const listed = data<PaymentPlanDto[]>(await asX('skyPlanner').get('/payment-plans'));
    expect(listed.some((p) => p.id === w.planId)).toBe(true);
    expect(listed.some((p) => p.id === data<PaymentPlanDto>(own).id)).toBe(true);
    expect(listed.some((p) => p.id === parkPlan.id)).toBe(false);
    expect((await asX('skyPlanner').get(`/payment-plans/${parkPlan.id}`)).status).toBe(404);
    // Plans usable in PARK for the owner: organization-wide + PARK, not SKY.
    const forPark = data<PaymentPlanDto[]>(
      await w.as('owner').get(`/payment-plans?projectId=${w.projects.p2}`),
    );
    expect(forPark.some((p) => p.id === parkPlan.id)).toBe(true);
    expect(forPark.some((p) => p.id === data<PaymentPlanDto>(own).id)).toBe(false);
  });

  it('sales executives read plans but cannot manage them; HR cannot read them', async () => {
    expect((await w.as('exec1').get('/payment-plans')).status).toBe(200);
    const res = await w
      .as('exec1')
      .send('post', '/payment-plans', { name: 'Mine', milestones: STANDARD_PLAN });
    expect(res.status).toBe(403);
    expect((await w.as('hr').get('/payment-plans')).status).toBe(403);
  });

  it('another organization cannot see or change the plans (404)', async () => {
    const other = w.as('otherOwner');
    expect((await other.get(`/payment-plans/${w.planId}`)).status).toBe(404);
    const put = await other.send('put', `/payment-plans/${w.planId}`, {
      name: 'Hijack',
      milestones: STANDARD_PLAN,
      version: 1,
    });
    expect(put.status).toBe(404);
    const theirs = data<PaymentPlanDto[]>(await other.get('/payment-plans'));
    expect(theirs.some((p) => p.id === w.planId)).toBe(false);
  });
});
