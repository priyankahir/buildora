import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuildingDto, ProjectDto, RoleDto, UnitDto } from '@buildora/shared';
import { withTenant } from '../../../database/tenant.js';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
  testPrisma,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Review fixes: internal floor price preserved, unit changes serialised by a row lock. */
describe.skipIf(!hasTestDatabase)('unit integrity (review)', () => {
  const app = buildDbTestApp();
  let orgId = '';
  const ids = { owner: '', pricer: '' };
  let building: BuildingDto;

  const as = (userId: string) => ({
    get: (path: string) =>
      request(app)
        .get(`/api/v1/organization${path}`)
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', orgId),
    send: (method: 'post' | 'put' | 'delete', path: string, body: object = {}) =>
      withCsrf(request(app)[method](`/api/v1/organization${path}`))
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', orgId)
        .send(body),
  });

  async function createUnit(unitNumber: string): Promise<UnitDto> {
    const res = await as(ids.owner).send('post', '/units', {
      buildingId: building.id,
      floorId: building.floors.find((f) => f.level === 1)!.id,
      unitNumber,
      unitType: 'APARTMENT',
      basePrice: '5000000',
    });
    expect(res.status).toBe(201);
    return res.body.data as UnitDto;
  }

  beforeAll(async () => {
    const owner = await createUser('Integrity Owner');
    const pricer = await createUser('Price Editor');
    ids.owner = owner.id;
    ids.pricer = pricer.id;
    orgId = (await createOrganization(owner.id, 'Integrity Builders')).id;

    const project = await as(ids.owner).send('post', '/projects', {
      name: 'Integrity Towers',
      code: 'INT',
      projectType: 'RESIDENTIAL',
    });
    expect(project.status).toBe(201);
    const b = await as(ids.owner).send(
      'post',
      `/projects/${(project.body.data as ProjectDto).id}/buildings`,
      { name: 'Tower A', code: 'A', kind: 'TOWER', highestLevel: 3 },
    );
    expect(b.status).toBe(201);
    building = b.body.data as BuildingDto;

    // A custom role that may EDIT prices but not SEE the internal floor price.
    const role = await as(ids.owner).send('post', '/roles', {
      name: 'Price editor (no floor price)',
      permissions: ['project.view', 'property.view', 'property.pricing.edit'],
    });
    expect(role.status).toBe(201);
    const memberId = await addMember(orgId, owner.id, pricer.id, []);
    const assign = await as(ids.owner).send('put', `/members/${memberId}/roles`, {
      roleIds: [(role.body.data as RoleDto).id],
    });
    expect(assign.status).toBe(204);
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('a price editor who cannot see the floor price does not wipe it', async () => {
    const unit = await createUnit('101');
    const set = await as(ids.owner).send('put', `/units/${unit.id}/pricing`, {
      basePrice: '5000000',
      floorPrice: '4800000',
      charges: [],
      version: unit.version,
    });
    expect(set.status).toBe(200);
    expect((set.body.data as UnitDto).floorPrice).toBe('4800000.00');

    // The editor's screen shows floorPrice = null, so it is not sent back.
    const seen = (await as(ids.pricer).get(`/units/${unit.id}`)).body.data as UnitDto;
    expect(seen.floorPrice).toBeNull();
    const edit = await as(ids.pricer).send('put', `/units/${unit.id}/pricing`, {
      basePrice: '5100000',
      charges: [{ chargeType: 'PARKING', label: 'Covered parking', amount: '300000' }],
      version: seen.version,
    });
    expect(edit.status).toBe(200);
    expect((edit.body.data as UnitDto).listPrice).toBe('5400000.00');

    const after = (await as(ids.owner).get(`/units/${unit.id}`)).body.data as UnitDto;
    expect(after.basePrice).toBe('5100000.00');
    expect(after.floorPrice).toBe('4800000.00'); // regression: used to become null
  });

  it('a unit put on hold by a concurrent transaction cannot be deleted', async () => {
    const unit = await createUnit('102');
    let pending: Promise<request.Response> | undefined;
    // Simulates the booking workflow: holds the unit row (uncommitted) while the
    // delete request arrives, then commits ON_HOLD.
    await withTenant(testPrisma(), { organizationId: orgId, userId: ids.owner }, async (tx) => {
      await tx.propertyUnit.update({
        where: { id: unit.id },
        data: { status: 'ON_HOLD', version: { increment: 1 } },
        select: { id: true },
      });
      pending = as(ids.owner)
        .send('delete', `/units/${unit.id}`)
        .then((r) => r);
      await sleep(700);
    });
    const res = await pending!;
    // Before the fix the delete read the stale AVAILABLE status and removed the unit.
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_STATE');
    const still = await as(ids.owner).get(`/units/${unit.id}`);
    expect(still.status).toBe(200);
    expect((still.body.data as UnitDto).status).toBe('ON_HOLD');
  });

  it('reports a duplicate building code on the code field', async () => {
    const res = await as(ids.owner).send('post', `/projects/${building.projectId}/buildings`, {
      name: 'Tower A again',
      code: 'A',
      kind: 'TOWER',
      highestLevel: 1,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.details).toEqual([
      { field: 'code', message: 'Already used in this project' },
    ]);
  });
});
