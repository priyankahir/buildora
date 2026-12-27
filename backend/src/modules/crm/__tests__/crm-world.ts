import { randomInt } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import type { Response, Test } from 'supertest';
import { expect } from 'vitest';
import type {
  AuditAction,
  AuditValue,
  LeadDto,
  LeadSourceDto,
  PermissionKey,
  ProjectDto,
  RoleDto,
} from '@buildora/shared';
import { withTenant, type TenantTx } from '../../../database/tenant.js';
import { uuidv7 } from '../../../shared/ids.js';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  testPrisma,
} from '../../../test/db.js';
import { TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';

/**
 * A realistic CRM organization for integration tests (real database, app role, RLS):
 * an owner, a sales manager (all leads), two sales executives (own leads), a read-only
 * member (sees all, changes nothing), an HR manager (no CRM access), a salesperson with
 * CRM access ONLY in project SKY, a suspended salesperson and custom roles — plus a
 * second organization for cross-tenant checks.
 */

type Role = 'owner' | 'manager' | 'exec1' | 'exec2' | 'reader' | 'hr' | 'scoped' | 'suspended';
type Custom = 'viewer' | 'editor';
export type Person = Role | Custom;

export interface CrmWorld {
  app: Express;
  orgId: string;
  otherOrgId: string;
  /** User ids (what the test authenticator receives). */
  users: Record<Person | 'otherOwner', string>;
  /** Membership ids (what the CRM API returns and accepts). */
  members: Record<Person, string>;
  names: Record<Person, string>;
  projects: { p1: string; p2: string; archived: string; foreign: string };
  sources: { walkIn: string; website: string; inactive: string; foreign: string };
  as: (person: Person | 'otherOwner', org?: string) => Api;
  /** Direct database access as the application role (RLS on), inside the main org. */
  db: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>;
}

export interface Api {
  get: (path: string) => Test;
  send: (method: 'post' | 'put' | 'patch' | 'delete', path: string, body?: object) => Test;
}

/** A unique, valid Indian mobile number ("9xxxxxxxxx"). */
export function phone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** The `data` of a JSON envelope (`{ data: T }`), typed by the caller. */
export function data<T>(res: Response & { body: { data?: T } }): T {
  return (res.body as { data: T }).data;
}

export function errorCode(res: Response): string | undefined {
  return (res.body as { error?: { code?: string } }).error?.code;
}

export function errorFields(res: Response): string[] {
  const details = (res.body as { error?: { details?: { field: string }[] } }).error?.details ?? [];
  return details.map((d) => d.field);
}

const NAMES: Record<Person, string> = {
  owner: 'Olga Owner',
  manager: 'Manav Manager',
  exec1: 'Esha Exec',
  exec2: 'Eklavya Exec',
  reader: 'Rohan Reader',
  hr: 'Hema HR',
  scoped: 'Sunil Scoped',
  suspended: 'Suresh Suspended',
  viewer: 'Vani Viewer',
  editor: 'Ekta Editor',
};

export async function createCrmWorld(): Promise<CrmWorld> {
  const app = buildDbTestApp();
  const userIds = {} as Record<Person | 'otherOwner', string>;
  for (const person of Object.keys(NAMES) as Person[]) {
    userIds[person] = (await createUser(NAMES[person])).id;
  }
  userIds.otherOwner = (await createUser('Other Owner')).id;
  const orgId = (await createOrganization(userIds.owner, 'CRM Builders')).id;
  const otherOrgId = (await createOrganization(userIds.otherOwner, 'Other CRM')).id;

  const memberIds = {} as Record<Person, string>;
  const roles: Partial<Record<Person, Parameters<typeof addMember>[3]>> = {
    manager: ['SALES_MANAGER'],
    exec1: ['SALES_EXECUTIVE'],
    exec2: ['SALES_EXECUTIVE'],
    reader: ['READ_ONLY'],
    hr: ['HR_MANAGER'],
    scoped: [],
    viewer: [],
    editor: [],
  };
  for (const [person, keys] of Object.entries(roles) as [
    Person,
    Parameters<typeof addMember>[3],
  ][]) {
    memberIds[person] = await addMember(orgId, userIds.owner, userIds[person], keys);
  }
  memberIds.suspended = await addMember(
    orgId,
    userIds.owner,
    userIds.suspended,
    ['SALES_EXECUTIVE'],
    'SUSPENDED',
  );

  const db = <T>(fn: (tx: TenantTx) => Promise<T>) =>
    withTenant(testPrisma(), { organizationId: orgId, userId: userIds.owner }, fn);
  memberIds.owner = (
    await db((tx) =>
      tx.organizationMember.findFirstOrThrow({
        where: { organizationId: orgId, userId: userIds.owner },
        select: { id: true },
      }),
    )
  ).id;

  const as = (
    person: Person | 'otherOwner',
    org = person === 'otherOwner' ? otherOrgId : orgId,
  ) => ({
    get: (path: string) =>
      request(app)
        .get(`/api/v1/organization${path}`)
        .set(TEST_USER_HEADER, userIds[person])
        .set('X-Organization-Id', org),
    send: (method: 'post' | 'put' | 'patch' | 'delete', path: string, body: object = {}) =>
      withCsrf(request(app)[method](`/api/v1/organization${path}`))
        .set(TEST_USER_HEADER, userIds[person])
        .set('X-Organization-Id', org)
        .send(body),
  });

  // Projects: SKY and PARK (the trial plan allows two active ones), an archived one, and
  // one in the other organization.
  const project = async (person: Person | 'otherOwner', code: string) => {
    const res = await as(person).send('post', '/projects', {
      name: `Project ${code}`,
      code,
      projectType: 'RESIDENTIAL',
    });
    expect(res.status).toBe(201);
    return data<ProjectDto>(res).id;
  };
  const p1 = await project('owner', 'SKY');
  const p2 = await project('owner', 'PARK');
  const foreign = await project('otherOwner', 'SKY');
  const archived = uuidv7();
  await db((tx) =>
    tx.project.create({
      data: {
        id: archived,
        organizationId: orgId,
        code: 'OLD',
        name: 'Project OLD',
        projectType: 'RESIDENTIAL',
        createdByMemberId: memberIds.owner,
        archivedAt: new Date(),
      },
      select: { id: true },
    }),
  );

  // Sunil sells only SKY: Sales Executive granted for that project alone.
  const roleList = data<RoleDto[]>(await as('owner').get('/roles'));
  const salesExec = roleList.find((r) => r.systemKey === 'SALES_EXECUTIVE');
  expect(salesExec).toBeDefined();
  const grant = await as('owner').send('put', `/members/${memberIds.scoped}/project-roles`, {
    projectId: p1,
    roleIds: [salesExec?.id],
  });
  expect(grant.status).toBe(204);

  // Custom roles: a lead viewer without customer access, and a lead editor who may
  // not create or view customers.
  const customRole = async (person: Person, name: string, permissions: PermissionKey[]) => {
    const created = await as('owner').send('post', '/roles', { name, permissions });
    expect(created.status).toBe(201);
    const res = await as('owner').send('put', `/members/${memberIds[person]}/roles`, {
      roleIds: [data<RoleDto>(created).id],
    });
    expect(res.status).toBe(204);
  };
  await customRole('viewer', 'Lead viewer', ['crm.lead.view_all']);
  await customRole('editor', 'Lead editor', ['crm.lead.view_all', 'crm.lead.edit']);

  // Lead sources: the defaults, one deactivated source and one from the other org.
  const sources = data<LeadSourceDto[]>(await as('owner').get('/crm/lead-sources'));
  const byName = (name: string) => {
    const source = sources.find((s) => s.name === name);
    expect(source).toBeDefined();
    return source?.id ?? '';
  };
  const inactive = await as('owner').send('post', '/crm/lead-sources', {
    name: 'Old hoarding',
    isActive: false,
    sortOrder: 50,
  });
  expect(inactive.status).toBe(201);
  const foreignSources = data<LeadSourceDto[]>(await as('otherOwner').get('/crm/lead-sources'));

  return {
    app,
    orgId,
    otherOrgId,
    users: userIds,
    members: memberIds,
    names: NAMES,
    projects: { p1, p2, archived, foreign },
    sources: {
      walkIn: byName('Walk-in'),
      website: byName('Website'),
      inactive: data<LeadSourceDto>(inactive).id,
      foreign: foreignSources[0]?.id ?? '',
    },
    as,
    db,
  };
}

/** Create a lead through the API (201 expected). */
export async function createLead(
  w: CrmWorld,
  person: Person,
  body: Record<string, unknown> = {},
): Promise<LeadDto> {
  const res = await w.as(person).send('post', '/crm/leads', {
    fullName: 'Test Lead',
    phone: phone(),
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return data<LeadDto>(res);
}

export async function getLead(w: CrmWorld, id: string): Promise<LeadDto> {
  const res = await w.as('owner').get(`/crm/leads/${id}`);
  expect(res.status).toBe(200);
  return data<LeadDto>(res);
}

export interface AuditRow {
  action: AuditAction;
  entityLabel: string | null;
  before: Record<string, AuditValue> | null;
  after: Record<string, AuditValue> | null;
}

/** Audit records about one entity, oldest first. */
export async function auditFor(w: CrmWorld, entityId: string): Promise<AuditRow[]> {
  const rows = await w.db((tx) =>
    tx.auditLog.findMany({
      where: { organizationId: w.orgId, entityId },
      orderBy: { id: 'asc' },
      select: { action: true, entityLabel: true, before: true, after: true },
    }),
  );
  return rows.map((r) => ({
    action: r.action as AuditAction,
    entityLabel: r.entityLabel,
    before: r.before as Record<string, AuditValue> | null,
    after: r.after as Record<string, AuditValue> | null,
  }));
}
