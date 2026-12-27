import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CustomerDetailDto, CustomerDto, CustomerKycDto } from '@buildora/shared';
import { withTenant } from '../../../database/tenant.js';
import { createSecretBox } from '../../../shared/secret-box.js';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
  ownerPrisma,
  testPrisma,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, testConfig, withCsrf } from '../../../test/helpers.js';

const PAN = 'ABCPE1234F';
const PAN_MASKED = 'XXXXXX234F';
const NEW_PAN = 'BCDQF9876K';
const NEW_PAN_MASKED = 'XXXXXX876K';
const AADHAAR_TYPED = '2345 6789 7531';
const AADHAAR = '234567897531';
const AADHAAR_MASKED = 'XXXX-XXXX-7531';

/** Nothing derived from an identity number may appear in an audit record. */
const NEVER_IN_AUDIT = [
  PAN,
  PAN.toLowerCase(),
  PAN_MASKED,
  '234F',
  NEW_PAN,
  NEW_PAN_MASKED,
  '876K',
  AADHAAR,
  AADHAAR_TYPED,
  AADHAAR_MASKED,
  '7531',
  '23456789',
];

/** Phase 6.2: KYC — encryption at rest, masking, audited reveal, verification rules. */
describe.skipIf(!hasTestDatabase)('customer KYC (API)', () => {
  const app = buildDbTestApp();
  const users = {
    owner: '',
    sales: '',
    manager: '',
    finance: '',
    reader: '',
    hr: '',
    otherOwner: '',
  };
  const members = { manager: '', finance: '' };
  let orgId = '';
  let otherOrgId = '';
  let kavya: CustomerDto;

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

  const kycPath = (customerId: string, suffix = '') => `/customers/${customerId}/kyc${suffix}`;

  async function createCustomer(fullName: string, phone: string): Promise<CustomerDto> {
    const res = await as(users.owner).send('post', '/customers', { fullName, phone });
    expect(res.status).toBe(201);
    return res.body.data as CustomerDto;
  }

  async function saveKyc(customerId: string, body: object, userId = users.sales) {
    const res = await as(userId).send('put', kycPath(customerId), body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.data as CustomerKycDto;
  }

  async function decide(customerId: string, body: object, userId = users.manager) {
    const res = await as(userId).send('post', kycPath(customerId, '/decision'), body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.data as CustomerKycDto;
  }

  /** The raw customer_kyc row as the database stores it (every column). */
  const rawKycRow = (customerId: string) =>
    ownerPrisma().$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.org_id', ${orgId}, true)`;
      const rows = await tx.$queryRaw<{ row: Record<string, unknown> }[]>`
        SELECT row_to_json(k) AS row FROM customer_kyc k WHERE customer_id = ${customerId}::uuid`;
      return rows[0]?.row ?? null;
    });

  const auditFor = (entityId: string) =>
    withTenant(testPrisma(), { organizationId: orgId, userId: users.owner }, (tx) =>
      tx.auditLog.findMany({
        where: { organizationId: orgId, entityId },
        select: { action: true, before: true, after: true, actorMemberId: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );

  beforeAll(async () => {
    const owner = await createUser('Kiran Owner');
    const sales = await createUser('Sahil Sales');
    const manager = await createUser('Manav Manager');
    const finance = await createUser('Farah Finance');
    const reader = await createUser('Rina Reader');
    const hr = await createUser('Harsh HR');
    const otherOwner = await createUser('Other KYC Owner');
    orgId = (await createOrganization(owner.id, 'KYC Builders')).id;
    otherOrgId = (await createOrganization(otherOwner.id, 'Other KYC')).id;
    await addMember(orgId, owner.id, sales.id, ['SALES_EXECUTIVE']);
    members.manager = await addMember(orgId, owner.id, manager.id, ['SALES_MANAGER']);
    members.finance = await addMember(orgId, owner.id, finance.id, ['FINANCE_MANAGER']);
    await addMember(orgId, owner.id, reader.id, ['READ_ONLY']);
    await addMember(orgId, owner.id, hr.id, ['HR_MANAGER']);
    Object.assign(users, {
      owner: owner.id,
      sales: sales.id,
      manager: manager.id,
      finance: finance.id,
      reader: reader.id,
      hr: hr.id,
      otherOwner: otherOwner.id,
    });
    kavya = await createCustomer('Kavya Iyer', '99000 11122');
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('recording numbers', () => {
    it('nothing recorded yet: KYC is null', async () => {
      const res = await as(users.reader).get(kycPath(kavya.id));
      expect(res.status).toBe(200);
      expect(res.body.data).toBeNull();
    });

    it('needs customer.edit', async () => {
      for (const userId of [users.reader, users.finance, users.hr]) {
        const res = await as(userId).send('put', kycPath(kavya.id), { pan: PAN });
        expect(res.status).toBe(403);
      }
    });

    it('a new record needs at least one number and no version', async () => {
      const empty = await as(users.sales).send('put', kycPath(kavya.id), {});
      expect(empty.status).toBe(422);
      expect(empty.body.error.details).toEqual([expect.objectContaining({ field: 'pan' })]);
      expect((await as(users.sales).send('put', kycPath(kavya.id), { pan: null })).status).toBe(
        422,
      );
      const versioned = await as(users.sales).send('put', kycPath(kavya.id), {
        pan: PAN,
        version: 1,
      });
      expect(versioned.status).toBe(409);
      expect(versioned.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('records PAN and Aadhaar; only masked values ever come back', async () => {
      const res = await as(users.sales).send('put', kycPath(kavya.id), {
        pan: PAN.toLowerCase(),
        aadhaar: AADHAAR_TYPED,
      });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        status: 'PENDING',
        panMasked: PAN_MASKED,
        aadhaarMasked: AADHAAR_MASKED,
        rejectionReason: null,
        verifiedBy: null,
        verifiedAt: null,
        version: 1,
        updatedAt: expect.any(String),
      });
      expect(res.headers['cache-control']).toBe('no-store');

      const responses = [
        res,
        await as(users.reader).get(kycPath(kavya.id)),
        await as(users.reader).get(`/customers/${kavya.id}`),
        await as(users.reader).get(`/customers?q=Kavya`),
      ];
      for (const r of responses) {
        expect(r.status).toBe(200);
        const text = JSON.stringify(r.body);
        expect(text).not.toContain(PAN);
        expect(text).not.toContain(AADHAAR);
        expect(text).not.toContain('23456789');
      }
      const detail = responses[2]!.body.data as CustomerDetailDto;
      expect(detail.kycStatus).toBe('PENDING');
      expect(detail.kyc).toMatchObject({ panMasked: PAN_MASKED, aadhaarMasked: AADHAAR_MASKED });
    });

    it('stores the PAN only encrypted (KYC key) and only the last 4 Aadhaar digits', async () => {
      const row = await rawKycRow(kavya.id);
      expect(row).not.toBeNull();
      const text = JSON.stringify(row);
      for (const secret of [PAN, PAN.toLowerCase(), AADHAAR, '23456789', '2345 6789']) {
        expect(text).not.toContain(secret);
      }
      expect(row!['pan_masked']).toBe(PAN_MASKED);
      expect(row!['aadhaar_last4']).toBe('7531');
      const sealed = row!['pan_encrypted'] as string;
      expect(sealed.startsWith('v1.')).toBe(true);
      expect(createSecretBox(testConfig().kyc.encryptionKey).decrypt(sealed)).toBe(PAN);
      // Not the MFA key: the two secrets must never be interchangeable.
      expect(() => createSecretBox(testConfig().mfa.encryptionKey).decrypt(sealed)).toThrow();
    });

    it('validation errors never echo identity numbers (and never crash)', async () => {
      const attempts: [object, string][] = [
        [{ pan: ['ABCPE5555Z'] }, 'ABCPE5555Z'],
        [{ pan: { value: 'ABCPE5555Z' } }, 'ABCPE5555Z'],
        [{ pan: 'ABCPE5555' }, 'ABCPE5555'],
        [{ aadhaar: ['987654321098'] }, '987654321098'],
        [{ aadhaar: { n: '987654321098' } }, '987654321098'],
        [{ aadhaar: '98765432109' }, '98765432109'],
        [{ aadhaar: '187654321098' }, '187654321098'],
        [['ABCPE5555Z', '987654321098'], 'ABCPE5555Z'],
        [{ version: ['ABCPE5555Z'] }, 'ABCPE5555Z'],
      ];
      for (const [body, secret] of attempts) {
        const res = await as(users.sales).send('put', kycPath(kavya.id), body);
        expect(res.status, JSON.stringify(body)).toBe(422);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(JSON.stringify(res.body)).not.toContain(secret);
      }
      const reason = await as(users.manager).send('post', kycPath(kavya.id, '/decision'), {
        decision: 'REJECTED',
        reason: ['ABCPE5555Z'],
        version: 1,
      });
      expect(reason.status).toBe(422);
      expect(JSON.stringify(reason.body)).not.toContain('ABCPE5555Z');
      // Nothing changed.
      expect((await as(users.reader).get(kycPath(kavya.id))).body.data.version).toBe(1);
    });

    it('a concurrent first recording is refused cleanly (409), never duplicated', async () => {
      const race = await createCustomer('Race Kyc', '99000 33344');
      const results = await Promise.all([
        as(users.sales).send('put', kycPath(race.id), { pan: PAN }),
        as(users.owner).send('put', kycPath(race.id), { aadhaar: AADHAAR_TYPED }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    });
  });

  describe('reveal', () => {
    it('is refused without customer.kyc.view (Sales Executive, Read Only, HR)', async () => {
      for (const userId of [users.sales, users.reader, users.hr]) {
        const res = await as(userId).send('post', kycPath(kavya.id, '/reveal'));
        expect(res.status).toBe(403);
        expect(JSON.stringify(res.body)).not.toContain(PAN);
      }
    });

    it('returns the full PAN to Sales/Finance Managers, uncached and audited', async () => {
      for (const [userId, memberId] of [
        [users.manager, members.manager],
        [users.finance, members.finance],
      ] as const) {
        const res = await as(userId).send('post', kycPath(kavya.id, '/reveal'));
        expect(res.status).toBe(200);
        expect(res.body.data).toEqual({ pan: PAN });
        expect(res.headers['cache-control']).toBe('no-store');
        const reveals = (await auditFor(kavya.id)).filter(
          (a) => a.action === 'customer.kyc_revealed' && a.actorMemberId === memberId,
        );
        expect(reveals).toHaveLength(1);
        expect(reveals[0]?.after).toEqual({ fields: ['pan'] });
      }
    });

    it('returns null without an audit record when no PAN is recorded', async () => {
      const bare = await createCustomer('Bare Customer', '99000 55566');
      const res = await as(users.manager).send('post', kycPath(bare.id, '/reveal'));
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ pan: null });
      expect((await auditFor(bare.id)).map((a) => a.action)).toEqual(['customer.created']);
    });
  });

  describe('verification', () => {
    it('needs customer.edit AND customer.kyc.view', async () => {
      // Sales Executive: edit but no KYC view. Finance Manager: KYC view but no edit.
      for (const userId of [users.sales, users.finance, users.reader]) {
        const res = await as(userId).send('post', kycPath(kavya.id, '/decision'), {
          decision: 'VERIFIED',
          version: 1,
        });
        expect(res.status).toBe(403);
      }
    });

    it('rejecting needs a reason, without identity numbers in it', async () => {
      const none = await as(users.manager).send('post', kycPath(kavya.id, '/decision'), {
        decision: 'REJECTED',
        reason: '   ',
        version: 1,
      });
      expect(none.status).toBe(422);
      for (const reason of [`PAN on card is ${NEW_PAN}`, 'Aadhaar 9876 5432 1098 on the card']) {
        const res = await as(users.manager).send('post', kycPath(kavya.id, '/decision'), {
          decision: 'REJECTED',
          reason,
          version: 1,
        });
        expect(res.status).toBe(422);
        expect(res.body.error.details).toEqual([expect.objectContaining({ field: 'reason' })]);
      }
    });

    it('rejects with a reason, then verifies (decider recorded both times, reason cleared)', async () => {
      const rejected = await decide(kavya.id, {
        decision: 'REJECTED',
        reason: 'Name on the PAN card does not match',
        version: 1,
      });
      // "Rejected by X on Y": the decider is recorded for rejections too.
      expect(rejected).toMatchObject({
        status: 'REJECTED',
        rejectionReason: 'Name on the PAN card does not match',
        verifiedBy: { id: members.manager, name: 'Manav Manager' },
        version: 2,
      });
      expect(rejected.verifiedAt).not.toBeNull();
      const verified = await decide(kavya.id, { decision: 'VERIFIED', version: 2 });
      expect(verified).toMatchObject({
        status: 'VERIFIED',
        rejectionReason: null,
        verifiedBy: { id: members.manager, name: 'Manav Manager' },
        version: 3,
      });
      expect(verified.verifiedAt).not.toBeNull();
      const listed = await as(users.reader).get('/customers?kycStatus=VERIFIED');
      expect((listed.body.data as CustomerDto[]).map((c) => c.id)).toEqual([kavya.id]);
    });

    it('stale versions are refused (optimistic locking)', async () => {
      const stale = await as(users.manager).send('post', kycPath(kavya.id, '/decision'), {
        decision: 'REJECTED',
        reason: 'Late',
        version: 2,
      });
      expect(stale.status).toBe(409);
      const noVersion = await as(users.sales).send('put', kycPath(kavya.id), { pan: NEW_PAN });
      expect(noVersion.status).toBe(409);
      const old = await as(users.sales).send('put', kycPath(kavya.id), {
        pan: NEW_PAN,
        version: 1,
      });
      expect(old.status).toBe(409);
    });

    it('re-entering the same PAN changes nothing; a changed number needs verifying again', async () => {
      const same = await saveKyc(kavya.id, { pan: PAN, version: 3 });
      expect(same).toMatchObject({ status: 'VERIFIED', version: 3 });

      // Only 4 Aadhaar digits are kept, so a re-entered Aadhaar always counts as a change.
      const aadhaar = await saveKyc(kavya.id, { aadhaar: AADHAAR_TYPED, version: 3 });
      expect(aadhaar).toMatchObject({
        status: 'PENDING',
        verifiedBy: null,
        verifiedAt: null,
        aadhaarMasked: AADHAAR_MASKED,
        version: 4,
      });

      await decide(kavya.id, { decision: 'VERIFIED', version: 4 });
      const changed = await saveKyc(kavya.id, { pan: NEW_PAN, version: 5 });
      expect(changed).toMatchObject({
        status: 'PENDING',
        panMasked: NEW_PAN_MASKED,
        aadhaarMasked: AADHAAR_MASKED, // left out → kept
        verifiedBy: null,
        version: 6,
      });
      const reveal = await as(users.manager).send('post', kycPath(kavya.id, '/reveal'));
      expect(reveal.body.data).toEqual({ pan: NEW_PAN });

      const updates = (await auditFor(kavya.id)).filter((a) => a.action === 'customer.kyc_updated');
      expect(updates.at(-1)).toMatchObject({
        before: { status: 'VERIFIED' },
        after: { panChanged: true, aadhaarChanged: false, status: 'PENDING' },
      });
    });

    it('null clears a number; verifying needs at least one number', async () => {
      const cleared = await saveKyc(kavya.id, { pan: null, aadhaar: '', version: 6 });
      expect(cleared).toMatchObject({ panMasked: null, aadhaarMasked: null, status: 'PENDING' });
      const row = await rawKycRow(kavya.id);
      expect(row).toMatchObject({ pan_masked: null, pan_encrypted: null, aadhaar_last4: null });

      const res = await as(users.manager).send('post', kycPath(kavya.id, '/decision'), {
        decision: 'VERIFIED',
        version: 7,
      });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('INVALID_STATE');
      expect(
        (await as(users.manager).send('post', kycPath(kavya.id, '/reveal'))).body.data,
      ).toEqual({ pan: null });

      const never = await createCustomer('Never Recorded', '99000 77788');
      const noRecord = await as(users.manager).send('post', kycPath(never.id, '/decision'), {
        decision: 'VERIFIED',
        version: 1,
      });
      expect(noRecord.status).toBe(422);
      expect(noRecord.body.error.code).toBe('INVALID_STATE');
    });
  });

  describe('archived customers and other organizations', () => {
    it('archived: KYC stays readable and revealable but cannot change', async () => {
      const archived = await createCustomer('Old Kyc', '99000 99900');
      await saveKyc(archived.id, { pan: PAN });
      expect((await as(users.owner).send('post', `/customers/${archived.id}/archive`)).status).toBe(
        204,
      );
      expect((await as(users.reader).get(kycPath(archived.id))).body.data.panMasked).toBe(
        PAN_MASKED,
      );
      expect(
        (await as(users.manager).send('post', kycPath(archived.id, '/reveal'))).body.data,
      ).toEqual({ pan: PAN });
      const save = await as(users.sales).send('put', kycPath(archived.id), {
        pan: NEW_PAN,
        version: 1,
      });
      expect(save.status).toBe(422);
      expect(save.body.error.code).toBe('INVALID_STATE');
      const decision = await as(users.manager).send('post', kycPath(archived.id, '/decision'), {
        decision: 'VERIFIED',
        version: 1,
      });
      expect(decision.status).toBe(422);
    });

    it('another organization gets 404 everywhere, even with customer.kyc.view there', async () => {
      const other = as(users.otherOwner, otherOrgId);
      expect((await other.get(kycPath(kavya.id))).status).toBe(404);
      expect((await other.send('put', kycPath(kavya.id), { pan: PAN })).status).toBe(404);
      expect(
        (
          await other.send('post', kycPath(kavya.id, '/decision'), {
            decision: 'VERIFIED',
            version: 1,
          })
        ).status,
      ).toBe(404);
      const reveal = await other.send('post', kycPath(kavya.id, '/reveal'));
      expect(reveal.status).toBe(404);
      expect(JSON.stringify(reveal.body)).not.toContain(NEW_PAN);
    });
  });

  describe('audit hygiene', () => {
    it('audit records describe KYC changes without any identity number, not even masked', async () => {
      const entries = await withTenant(
        testPrisma(),
        { organizationId: orgId, userId: users.owner },
        (tx) =>
          tx.auditLog.findMany({
            where: { organizationId: orgId, entityType: 'customer' },
            select: { action: true, before: true, after: true, entityLabel: true },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          }),
      );
      const actions = new Set(entries.map((e) => e.action));
      for (const action of [
        'customer.created',
        'customer.kyc_updated',
        'customer.kyc_verified',
        'customer.kyc_revealed',
        'customer.archived',
      ]) {
        expect(actions.has(action)).toBe(true);
      }
      for (const entry of entries) {
        const text = JSON.stringify(entry);
        for (const secret of NEVER_IN_AUDIT) expect(text, entry.action).not.toContain(secret);
      }
      const firstRecord = entries.find(
        (e) => e.action === 'customer.kyc_updated' && e.before === null,
      );
      expect(firstRecord?.after).toEqual({
        panChanged: true,
        aadhaarChanged: true,
        status: 'PENDING',
      });
    });
  });
});
