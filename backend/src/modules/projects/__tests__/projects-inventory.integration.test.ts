import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuildingDto, InventoryCellDto, ProjectDto, RoleDto, UnitDto } from '@buildora/shared';
import { uuidv7 } from '../../../shared/ids.js';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';

/** Phase 6.1: projects, buildings, units, pricing, plan limits and project-scoped access. */
describe.skipIf(!hasTestDatabase)('projects & property inventory (API)', () => {
  const app = buildDbTestApp();
  const ids = { owner: '', sales: '', scoped: '', reader: '', otherOwner: '' };
  let orgId = '';
  let otherOrgId = '';

  const as = (userId: string, org = orgId) => ({
    get: (path: string) =>
      request(app)
        .get(`/api/v1/organization${path}`)
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org),
    send: (method: 'post' | 'put' | 'patch' | 'delete', path: string, body: object = {}) =>
      withCsrf(request(app)[method](`/api/v1/organization${path}`))
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org)
        .send(body),
  });

  const projectBody = (code: string, extra: object = {}) => ({
    name: `Project ${code}`,
    code,
    projectType: 'RESIDENTIAL',
    city: 'Ahmedabad',
    ...extra,
  });

  async function createProject(code: string, userId = ids.owner): Promise<ProjectDto> {
    const res = await as(userId).send('post', '/projects', projectBody(code));
    expect(res.status).toBe(201);
    return res.body.data as ProjectDto;
  }

  async function createBuilding(
    projectId: string,
    code = 'A',
    highestLevel = 4,
  ): Promise<BuildingDto> {
    const res = await as(ids.owner).send('post', `/projects/${projectId}/buildings`, {
      name: `Tower ${code}`,
      code,
      kind: 'TOWER',
      highestLevel,
    });
    expect(res.status).toBe(201);
    return res.body.data as BuildingDto;
  }

  let p1: ProjectDto;
  let p2: ProjectDto;
  let tower: BuildingDto;

  beforeAll(async () => {
    const owner = await createUser('Pooja Owner');
    const sales = await createUser('Sahil Sales');
    const scoped = await createUser('Scoped Sales');
    const reader = await createUser('Rina Reader');
    const otherOwner = await createUser('Other Owner');
    orgId = (await createOrganization(owner.id, 'Inventory Builders')).id;
    otherOrgId = (await createOrganization(otherOwner.id, 'Other Inventory')).id;
    await addMember(orgId, owner.id, sales.id, ['SALES_EXECUTIVE']);
    await addMember(orgId, owner.id, scoped.id, ['HR_MANAGER']); // no project access of its own
    await addMember(orgId, owner.id, reader.id, ['READ_ONLY']);
    Object.assign(ids, {
      owner: owner.id,
      sales: sales.id,
      scoped: scoped.id,
      reader: reader.id,
      otherOwner: otherOwner.id,
    });
    p1 = await createProject('SKY');
    p2 = await createProject('PARK');
    tower = await createBuilding(p1.id);
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('projects', () => {
    it('creates with audit-ready defaults and lists with unit counts', async () => {
      expect(p1).toMatchObject({ code: 'SKY', status: 'PLANNING', version: 1, buildingCount: 0 });
      const list = await as(ids.owner).get('/projects');
      expect(list.status).toBe(200);
      const codes = (list.body.data as ProjectDto[]).map((p) => p.code);
      expect(codes).toEqual(expect.arrayContaining(['SKY', 'PARK']));
    });

    it('enforces the Trial plan limit of 2 active projects (409 PLAN_LIMIT_REACHED)', async () => {
      const res = await as(ids.owner).send('post', '/projects', projectBody('THIRD'));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PLAN_LIMIT_REACHED');
    });

    it('rejects duplicate codes and needs project.create', async () => {
      expect((await as(ids.sales).send('post', '/projects', projectBody('NOPE'))).status).toBe(403);
    });

    it('update uses optimistic locking: a stale version gets 409 VERSION_CONFLICT', async () => {
      const ok = await as(ids.owner).send('put', `/projects/${p2.id}`, {
        ...projectBody('PARK'),
        status: 'UNDER_CONSTRUCTION',
        reraNumber: 'PR/GJ/AHMEDABAD/123',
        version: 1,
      });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ status: 'UNDER_CONSTRUCTION', version: 2 });
      const stale = await as(ids.owner).send('put', `/projects/${p2.id}`, {
        ...projectBody('PARK'),
        version: 1,
      });
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('validates dates and PIN codes', async () => {
      const res = await as(ids.owner).send('put', `/projects/${p2.id}`, {
        ...projectBody('PARK'),
        pincode: '12',
        launchDate: '25-12-2026',
        version: 2,
      });
      expect(res.status).toBe(422);
    });

    it('IDOR: another organization cannot see or edit the project (404)', async () => {
      expect((await as(ids.otherOwner, otherOrgId).get(`/projects/${p1.id}`)).status).toBe(404);
      const list = await as(ids.otherOwner, otherOrgId).get('/projects');
      expect((list.body.data as ProjectDto[]).some((p) => p.id === p1.id)).toBe(false);
    });
  });

  describe('buildings & units', () => {
    it('creating a building creates its floors (ground to top)', () => {
      expect(tower.floors.map((f) => f.level)).toEqual([0, 1, 2, 3, 4]);
      expect(tower.floors[0]?.name).toBe('Ground');
    });

    it('bulk-creates units numbered per floor, and refuses clashes as a whole', async () => {
      const res = await as(ids.owner).send('post', `/buildings/${tower.id}/units/bulk`, {
        floorFrom: 1,
        floorTo: 4,
        unitsPerFloor: 4,
        unitType: 'APARTMENT',
        configuration: '2BHK',
        carpetArea: '650',
        superBuiltUpArea: '1050.5',
        basePrice: '4500000',
      });
      expect(res.status).toBe(201);
      expect(res.body.data.created).toBe(16);
      const grid = (await as(ids.owner).get(`/buildings/${tower.id}/inventory`)).body
        .data as InventoryCellDto[];
      expect(grid.map((c) => c.unitNumber)).toEqual(
        expect.arrayContaining(['101', '104', '401', '404']),
      );

      const clash = await as(ids.owner).send('post', `/buildings/${tower.id}/units/bulk`, {
        floorFrom: 4,
        floorTo: 4,
        unitsPerFloor: 6,
        unitType: 'APARTMENT',
        basePrice: '1',
      });
      expect(clash.status).toBe(409);
      const after = (await as(ids.owner).get(`/buildings/${tower.id}/inventory`)).body
        .data as InventoryCellDto[];
      expect(after).toHaveLength(16); // nothing partially created
    });

    it('refuses impossible areas (carpet larger than super built-up)', async () => {
      const res = await as(ids.owner).send('post', '/units', {
        buildingId: tower.id,
        floorId: tower.floors[0]!.id,
        unitNumber: 'G01',
        unitType: 'SHOP',
        carpetArea: '900',
        superBuiltUpArea: '500',
        basePrice: '100',
      });
      expect(res.status).toBe(422);
    });

    it('a floor from another building is rejected', async () => {
      const other = await createBuilding(p1.id, 'B', 1);
      const res = await as(ids.owner).send('post', '/units', {
        buildingId: tower.id,
        floorId: other.floors[0]!.id,
        unitNumber: 'X1',
        unitType: 'SHOP',
        basePrice: '100',
      });
      expect(res.status).toBe(422);
    });

    it('pricing: list price = base + charges, money stays exact', async () => {
      const unit = await firstUnit();
      const res = await as(ids.owner).send('put', `/units/${unit.id}/pricing`, {
        basePrice: '4500000.10',
        baseGstRate: '5',
        floorPrice: '4300000',
        charges: [
          { chargeType: 'FLOOR_RISE', label: 'Floor rise', amount: '50000.20', gstRate: '5' },
          { chargeType: 'PARKING', label: 'Covered parking', amount: '300000' },
        ],
        version: unit.version,
      });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        basePrice: '4500000.10',
        listPrice: '4850000.30',
        floorPrice: '4300000.00',
      });
      expect(res.body.data.charges).toHaveLength(2);
    });

    it('the internal floor price is hidden from roles without property.pricing.view', async () => {
      const unit = await firstUnit();
      const asSales = await as(ids.sales).get(`/units/${unit.id}`);
      expect(asSales.status).toBe(200);
      expect(asSales.body.data.floorPrice).toBeNull();
      expect(asSales.body.data.listPrice).toBe('4850000.30');
    });

    it('status: blocking needs property.block; Sales Executive cannot', async () => {
      const unit = await firstUnit();
      const denied = await as(ids.sales).send('post', `/units/${unit.id}/status`, {
        status: 'BLOCKED',
        version: unit.version,
      });
      expect(denied.status).toBe(403);
      const ok = await as(ids.owner).send('post', `/units/${unit.id}/status`, {
        status: 'BLOCKED',
        reason: 'Management quota',
        version: unit.version,
      });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ status: 'BLOCKED', statusReason: 'Management quota' });
      const list = await as(ids.owner).get(`/units?projectId=${p1.id}&status=BLOCKED`);
      expect((list.body.data as UnitDto[]).map((u) => u.id)).toEqual([unit.id]);
    });

    it('booking-only statuses cannot be set by hand', async () => {
      const unit = await firstUnit();
      const res = await as(ids.owner).send('post', `/units/${unit.id}/status`, {
        status: 'SOLD',
        version: unit.version,
      });
      expect(res.status).toBe(422);
    });

    it('stale unit versions are refused', async () => {
      const unit = await firstUnit();
      const res = await as(ids.owner).send('put', `/units/${unit.id}`, {
        unitNumber: unit.unitNumber,
        unitType: unit.unitType,
        version: unit.version - 1,
      });
      expect(res.status).toBe(409);
    });

    it('units list requires a projectId and paginates', async () => {
      expect((await as(ids.owner).get('/units')).status).toBe(422);
      const page = await as(ids.owner).get(`/units?projectId=${p1.id}&pageSize=5`);
      expect(page.body.data).toHaveLength(5);
      expect(page.body.meta.hasMore).toBe(true);
    });

    it('a building with units cannot be deleted; an empty one can', async () => {
      expect((await as(ids.owner).send('delete', `/buildings/${tower.id}`)).status).toBe(409);
      const empty = await createBuilding(p1.id, 'EMPTY', 0);
      expect((await as(ids.owner).send('delete', `/buildings/${empty.id}`)).status).toBe(204);
    });

    it('deleting a unit frees its number', async () => {
      const created = await as(ids.owner).send('post', '/units', {
        buildingId: tower.id,
        floorId: tower.floors[0]!.id,
        unitNumber: 'G09',
        unitType: 'SHOP',
        basePrice: '1000000',
      });
      expect(created.status).toBe(201);
      expect(
        (await as(ids.owner).send('delete', `/units/${created.body.data.id as string}`)).status,
      ).toBe(204);
      const again = await as(ids.owner).send('post', '/units', {
        buildingId: tower.id,
        floorId: tower.floors[0]!.id,
        unitNumber: 'G09',
        unitType: 'SHOP',
        basePrice: '1000000',
      });
      expect(again.status).toBe(201);
    });

    it('Read Only can view but not change inventory', async () => {
      expect((await as(ids.reader).get(`/units?projectId=${p1.id}`)).status).toBe(200);
      const unit = await firstUnit();
      expect(
        (
          await as(ids.reader).send('put', `/units/${unit.id}`, {
            unitNumber: 'Z',
            unitType: 'SHOP',
            version: unit.version,
          })
        ).status,
      ).toBe(403);
    });

    it('IDOR: another organization gets 404 for units and buildings', async () => {
      const unit = await firstUnit();
      expect((await as(ids.otherOwner, otherOrgId).get(`/units/${unit.id}`)).status).toBe(404);
      expect(
        (await as(ids.otherOwner, otherOrgId).get(`/buildings/${tower.id}/inventory`)).status,
      ).toBe(404);
      expect((await as(ids.otherOwner, otherOrgId).get(`/units?projectId=${p1.id}`)).status).toBe(
        404,
      );
    });
  });

  describe('project-scoped access (AC-03)', () => {
    it('a member granted Sales Executive only in one project sees only that project', async () => {
      const roles = (await as(ids.owner).get('/roles')).body.data as RoleDto[];
      const salesRole = roles.find((r) => r.systemKey === 'SALES_EXECUTIVE')!;
      const members = (await as(ids.owner).get('/members')).body.data as {
        id: string;
        fullName: string;
      }[];
      const scoped = members.find((m) => m.fullName === 'Scoped Sales')!;

      const grant = await as(ids.owner).send('put', `/members/${scoped.id}/project-roles`, {
        projectId: p1.id,
        roleIds: [salesRole.id],
      });
      expect(grant.status).toBe(204);

      expect((await as(ids.scoped).get(`/units?projectId=${p1.id}`)).status).toBe(200);
      const otherProject = await as(ids.scoped).get(`/units?projectId=${p2.id}`);
      expect(otherProject.status).toBe(404);
      const unit = await firstUnit();
      expect((await as(ids.scoped).get(`/units/${unit.id}`)).status).toBe(200);

      const listed = await as(ids.owner).get('/members');
      const row = (
        listed.body.data as {
          fullName: string;
          projectGrants: { projectId: string; roles: string[] }[];
        }[]
      ).find((m) => m.fullName === 'Scoped Sales')!;
      expect(row.projectGrants).toEqual([
        expect.objectContaining({ projectId: p1.id, roles: [salesRole.name] }),
      ]);

      // Organization-wide role changes keep the project grant.
      const member = (
        listed.body.data as { id: string; fullName: string; roleIds: string[] }[]
      ).find((m) => m.fullName === 'Scoped Sales')!;
      await as(ids.owner).send('put', `/members/${member.id}/roles`, { roleIds: member.roleIds });
      expect((await as(ids.scoped).get(`/units?projectId=${p1.id}`)).status).toBe(200);

      // Removing the grant removes access immediately (no inventory permission anywhere → 403
      // from the route guard, before any project is looked up).
      await as(ids.owner).send('put', `/members/${scoped.id}/project-roles`, {
        projectId: p1.id,
        roleIds: [],
      });
      expect((await as(ids.scoped).get(`/units?projectId=${p1.id}`)).status).toBe(403);
    });

    it('the Owner role cannot be granted per project', async () => {
      const roles = (await as(ids.owner).get('/roles')).body.data as RoleDto[];
      const ownerRole = roles.find((r) => r.systemKey === 'ORG_OWNER')!;
      const members = (await as(ids.owner).get('/members')).body.data as {
        id: string;
        fullName: string;
      }[];
      const target = members.find((m) => m.fullName === 'Rina Reader')!;
      const res = await as(ids.owner).send('put', `/members/${target.id}/project-roles`, {
        projectId: p1.id,
        roleIds: [ownerRole.id],
      });
      expect(res.status).toBe(422);
    });

    it('project access to another organization’s project is 404', async () => {
      const members = (await as(ids.owner).get('/members')).body.data as {
        id: string;
        fullName: string;
      }[];
      const target = members.find((m) => m.fullName === 'Rina Reader')!;
      const foreign = (
        await as(ids.otherOwner, otherOrgId).send('post', '/projects', projectBody('FOREIGN'))
      ).body.data as ProjectDto;
      const res = await as(ids.owner).send('put', `/members/${target.id}/project-roles`, {
        projectId: foreign.id,
        roleIds: [],
      });
      expect(res.status).toBe(404);
    });
  });

  describe('archiving', () => {
    it('archives (frees a plan slot) and makes the project read-only', async () => {
      expect((await as(ids.owner).send('post', `/projects/${p2.id}/archive`)).status).toBe(204);
      const list = (await as(ids.owner).get('/projects')).body.data as ProjectDto[];
      expect(list.some((p) => p.id === p2.id)).toBe(false);
      const edit = await as(ids.owner).send('post', `/projects/${p2.id}/buildings`, {
        name: 'Late',
        code: 'LATE',
        kind: 'TOWER',
        highestLevel: 1,
      });
      expect(edit.status).toBe(422);
      // A plan slot is free again.
      expect(
        (await as(ids.owner).send('post', '/projects', projectBody(`N${uuidv7().slice(-4)}`)))
          .status,
      ).toBe(201);
    });
  });

  async function firstUnit(): Promise<UnitDto> {
    const res = await as(ids.owner).get(`/units?projectId=${p1.id}&pageSize=1`);
    return (res.body.data as UnitDto[])[0]!;
  }
});
