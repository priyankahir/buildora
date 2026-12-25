import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ProjectDto, RoleDto } from '@buildora/shared';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';

/**
 * Project-scoped grants (docs/SECURITY.md §3, check #4): a member whose roles apply only
 * inside one project sees that project and nothing else, and access to an archived
 * project can still be taken away.
 */
describe.skipIf(!hasTestDatabase)('project-scoped grants', () => {
  const app = buildDbTestApp();
  let orgId = '';
  let otherOrgId = '';
  const ids = { owner: '', scoped: '', scopedMember: '', otherOwner: '' };
  const projects = { p1: '', p2: '', foreign: '' };
  let salesRoleId = '';

  const as = (userId: string, org = orgId) => ({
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

  async function createProject(userId: string, code: string, org = orgId): Promise<string> {
    const res = await as(userId, org).send('post', '/projects', {
      name: `Project ${code}`,
      code,
      projectType: 'RESIDENTIAL',
    });
    expect(res.status).toBe(201);
    return (res.body.data as ProjectDto).id;
  }

  beforeAll(async () => {
    const owner = await createUser('Scope Owner');
    const scoped = await createUser('Scoped Sales');
    const otherOwner = await createUser('Other Scope Owner');
    ids.owner = owner.id;
    ids.scoped = scoped.id;
    ids.otherOwner = otherOwner.id;
    orgId = (await createOrganization(owner.id, 'Scope Builders')).id;
    otherOrgId = (await createOrganization(otherOwner.id, 'Other Scope Builders')).id;
    // A member WITHOUT any organization-wide role.
    ids.scopedMember = await addMember(orgId, owner.id, scoped.id, []);

    projects.p1 = await createProject(ids.owner, 'P1');
    projects.p2 = await createProject(ids.owner, 'P2');
    projects.foreign = await createProject(ids.otherOwner, 'P1', otherOrgId);

    const roles = (await as(ids.owner).get('/roles')).body.data as RoleDto[];
    salesRoleId = roles.find((r) => r.systemKey === 'SALES_EXECUTIVE')!.id;
    const grant = await as(ids.owner).send('put', `/members/${ids.scopedMember}/project-roles`, {
      projectId: projects.p1,
      roleIds: [salesRoleId],
    });
    expect(grant.status).toBe(204);
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('lists and opens only the granted project', async () => {
    const list = await as(ids.scoped).get('/projects');
    expect(list.status).toBe(200);
    expect((list.body.data as ProjectDto[]).map((p) => p.id)).toEqual([projects.p1]);

    expect((await as(ids.scoped).get(`/projects/${projects.p1}`)).status).toBe(200);
    // Not granted, and another organization's project: identical 404s.
    expect((await as(ids.scoped).get(`/projects/${projects.p2}`)).status).toBe(404);
    expect((await as(ids.scoped).get(`/projects/${projects.foreign}`)).status).toBe(404);
    expect((await as(ids.scoped).get(`/projects/${projects.p2}/buildings`)).status).toBe(404);
  });

  it('a project-scoped role never grants organization-wide actions', async () => {
    // Sales executives may not create projects; a project-scoped grant changes nothing.
    const res = await as(ids.scoped).send('post', '/projects', {
      name: 'Sneaky',
      code: 'SNEAK',
      projectType: 'RESIDENTIAL',
    });
    expect(res.status).toBe(403);
  });

  it('refuses granting the Owner role inside a project', async () => {
    const roles = (await as(ids.owner).get('/roles')).body.data as RoleDto[];
    const ownerRole = roles.find((r) => r.systemKey === 'ORG_OWNER')!;
    const res = await as(ids.owner).send('put', `/members/${ids.scopedMember}/project-roles`, {
      projectId: projects.p2,
      roleIds: [ownerRole.id],
    });
    expect(res.status).toBe(422);
  });

  it('access to an archived project can be removed, but not granted', async () => {
    const archived = projects.p2; // the trial plan allows two active projects
    const grant = await as(ids.owner).send('put', `/members/${ids.scopedMember}/project-roles`, {
      projectId: archived,
      roleIds: [salesRoleId],
    });
    expect(grant.status).toBe(204);
    expect((await as(ids.owner).send('post', `/projects/${archived}/archive`)).status).toBe(204);

    // The grant still applies to the archived project (it stays readable)…
    expect((await as(ids.scoped).get(`/projects/${archived}`)).status).toBe(200);

    // …new grants are refused…
    const regrant = await as(ids.owner).send('put', `/members/${ids.scopedMember}/project-roles`, {
      projectId: archived,
      roleIds: [salesRoleId],
    });
    expect(regrant.status).toBe(422);
    expect(regrant.body.error.code).toBe('INVALID_STATE');

    // …but removing access works (regression: it used to answer 404, so it was impossible).
    const revoke = await as(ids.owner).send('put', `/members/${ids.scopedMember}/project-roles`, {
      projectId: archived,
      roleIds: [],
    });
    expect(revoke.status).toBe(204);
    expect((await as(ids.scoped).get(`/projects/${archived}`)).status).toBe(404);
  });

  it('cannot grant roles for another organization’s project', async () => {
    const res = await as(ids.owner).send('put', `/members/${ids.scopedMember}/project-roles`, {
      projectId: projects.foreign,
      roleIds: [salesRoleId],
    });
    expect(res.status).toBe(404);
  });
});
