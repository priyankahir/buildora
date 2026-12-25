import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuditLogDto, ProjectDto } from '@buildora/shared';
import {
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';

/** Review fix: every project edit leaves an audit record (SEC-AUD). */
describe.skipIf(!hasTestDatabase)('project update audit (review)', () => {
  const app = buildDbTestApp();
  let orgId = '';
  let ownerId = '';

  const get = (path: string) =>
    request(app)
      .get(`/api/v1/organization${path}`)
      .set(TEST_USER_HEADER, ownerId)
      .set('X-Organization-Id', orgId);
  const send = (method: 'post' | 'put', path: string, body: object) =>
    withCsrf(request(app)[method](`/api/v1/organization${path}`))
      .set(TEST_USER_HEADER, ownerId)
      .set('X-Organization-Id', orgId)
      .send(body);

  beforeAll(async () => {
    const owner = await createUser('Audit Owner');
    ownerId = owner.id;
    orgId = (await createOrganization(owner.id, 'Audit Builders')).id;
  });

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('records a change of only the address, PIN code and description', async () => {
    const base = { name: 'Lake View', code: 'LV', projectType: 'RESIDENTIAL' };
    const created = await send('post', '/projects', base);
    expect(created.status).toBe(201);
    const project = created.body.data as ProjectDto;

    const updated = await send('put', `/projects/${project.id}`, {
      ...base,
      addressLine: 'Plot 7, Ring Road',
      pincode: '560001',
      description: 'Phase 1 towers',
      version: project.version,
    });
    expect(updated.status).toBe(200);

    const logs = (await get('/audit-logs?action=project.updated')).body.data as AuditLogDto[];
    const entry = logs.find((l) => l.entityId === project.id);
    // Regression: these fields were not compared, so no audit record was written.
    expect(entry?.after).toEqual({
      addressLine: 'Plot 7, Ring Road',
      pincode: '560001',
      description: 'Phase 1 towers',
    });
    expect(entry?.before).toEqual({ addressLine: null, pincode: null, description: null });
  });
});
