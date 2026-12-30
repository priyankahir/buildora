import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AccountDto,
  BookingDto,
  DocumentDto,
  InvoiceDto,
  OrganizationProfileDto,
  PaymentDto,
  UploadTicketDto,
} from '@buildora/shared';
import { createDatabaseProbe } from '../../../database/database-probe.js';
import { addMember, createUser, disconnectTestClients, testPrisma } from '../../../test/db.js';
import {
  buildTestApp,
  hasTestDatabase,
  TEST_USER_HEADER,
  testConfig,
  withCsrf,
} from '../../../test/helpers.js';
import {
  createBookingWorld,
  holdUnit,
  soldBooking,
  type BookingWorld,
} from '../../bookings/__tests__/booking-world.js';
import { data, errorCode, errorFields } from '../../crm/__tests__/crm-world.js';
import { memoryTransport } from '../../email/email.service.js';
import type { FileScanner } from '../file-checks.js';
import { isPdf } from '../pdf/pdf-engine.js';

type Who = 'owner' | 'accountant' | 'hr' | 'reader' | 'otherOwner';

/** Smallest valid-looking PNG / JPEG headers (the signature check reads the first bytes). */
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('png-body'),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jpeg-body')]);
/** The test scanner flags files containing this marker (like an antivirus signature). */
const EICAR_MARKER = 'TEST-MALWARE-SIGNATURE';

/** Collects a binary response body (superagent hands the parser the raw HTTP response). */
const binaryParser = (
  res: request.Response,
  cb: (err: Error | null, body: Buffer) => void,
): void => {
  const stream = res as unknown as IncomingMessage;
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  stream.on('end', () => {
    cb(null, Buffer.concat(chunks));
  });
};

describe.skipIf(!hasTestDatabase)('documents, letterhead and PDFs (Phase 6.5)', () => {
  let w: BookingWorld;
  let accountant = '';
  let bank: AccountDto;
  const mail = memoryTransport();
  const storageDir = join(tmpdir(), `buildora-docs-${randomUUID()}`);
  const scanner: FileScanner = {
    name: 'test',
    scan: ({ bytes }) =>
      Promise.resolve(
        bytes.includes(EICAR_MARKER)
          ? { clean: false, reason: 'The file failed the malware scan.' }
          : { clean: true },
      ),
  };
  const prisma = testPrisma();
  const app = buildTestApp({
    prisma,
    database: createDatabaseProbe(prisma),
    emailTransport: mail,
    fileScanner: scanner,
    config: testConfig({
      storage: { driver: 'local', localDir: storageDir, s3Bucket: undefined, s3Region: undefined },
    }),
  });

  const userOf = (who: Who) =>
    who === 'accountant' ? accountant : who === 'otherOwner' ? w.users.otherOwner : w.users[who];
  const orgOf = (who: Who) => (who === 'otherOwner' ? w.otherOrgId : w.orgId);
  const get = (who: Who, path: string) =>
    request(app)
      .get(`/api/v1/organization${path}`)
      .set(TEST_USER_HEADER, userOf(who))
      .set('X-Organization-Id', orgOf(who));
  const getFile = (who: Who, path: string) => get(who, path).buffer(true).parse(binaryParser);
  const send = (who: Who, method: 'post' | 'put' | 'delete', path: string, body: object = {}) =>
    withCsrf(request(app)[method](`/api/v1/organization${path}`))
      .set(TEST_USER_HEADER, userOf(who))
      .set('X-Organization-Id', orgOf(who))
      .send(body);
  const putBytes = (who: Who, url: string, bytes: Buffer, contentType: string) =>
    withCsrf(request(app).put(url))
      .set(TEST_USER_HEADER, userOf(who))
      .set('X-Organization-Id', orgOf(who))
      .set('Content-Type', contentType)
      .send(bytes);

  async function cleared(booking: BookingDto, amount = '100000'): Promise<PaymentDto> {
    const res = await withCsrf(request(app).post('/api/v1/organization/finance/payments'))
      .set(TEST_USER_HEADER, w.users.owner)
      .set('X-Organization-Id', w.orgId)
      .set('Idempotency-Key', randomUUID())
      .send({
        bookingId: booking.id,
        amount,
        mode: 'NEFT',
        referenceNumber: 'UTR123',
        paymentDate: '2026-12-20',
        depositAccountId: bank.id,
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return data<PaymentDto>(res);
  }

  /** Ticket → bytes → complete; returns the complete response. */
  async function upload(
    who: Who,
    category: 'PAYMENT_PROOF' | 'ORGANIZATION_LOGO',
    entityId: string | null,
    bytes: Buffer,
    contentType = 'image/png',
    fileName = 'proof.png',
  ) {
    const ticketRes = await send(who, 'post', '/documents/upload-url', {
      category,
      entityId,
      fileName,
      contentType,
      sizeBytes: bytes.length,
    });
    expect(ticketRes.status, JSON.stringify(ticketRes.body)).toBe(201);
    const ticket = data<UploadTicketDto>(ticketRes);
    expect(ticket.method).toBe('api-put');
    const put = await putBytes(who, ticket.url, bytes, contentType);
    expect(put.status, JSON.stringify(put.body)).toBe(204);
    return {
      ticket,
      complete: await send(who, 'post', `/documents/${ticket.documentId}/complete`),
    };
  }

  beforeAll(async () => {
    w = await createBookingWorld();
    const user = await createUser('Docs Accountant');
    await addMember(w.orgId, w.users.owner, user.id, ['ACCOUNTANT']);
    accountant = user.id;
    const accounts = data<AccountDto[]>(await get('owner', '/finance/deposit-accounts'));
    const found = accounts.find((a) => a.systemKey === 'BANK');
    if (!found) throw new Error('No bank account');
    bank = found;
  }, 240_000);

  afterAll(async () => {
    await disconnectTestClients();
    await rm(storageDir, { recursive: true, force: true });
  });

  // ─── Payment proof uploads ─────────────────────────────────────────────────────

  describe('payment proofs', () => {
    it('uploads, lists, downloads through a signed link, and audits', async () => {
      const payment = await cleared(await soldBooking(w));
      const { complete } = await upload('accountant', 'PAYMENT_PROOF', payment.id, PNG);
      expect(complete.status, JSON.stringify(complete.body)).toBe(200);
      const doc = data<DocumentDto>(complete);
      expect(doc).toMatchObject({
        status: 'AVAILABLE',
        entityId: payment.id,
        sizeBytes: PNG.length,
      });

      const list = await get('owner', `/documents?entityType=PAYMENT&entityId=${payment.id}`);
      expect(data<DocumentDto[]>(list).map((d) => d.id)).toEqual([doc.id]);

      const link = await get('owner', `/documents/${doc.id}/download-url`);
      expect(link.status).toBe(200);
      const url = data<{ url: string }>(link).url;
      expect(url).toMatch(/^\/api\/v1\/files\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      // The signed link works without a session (the token is the authorisation).
      const file = await request(app).get(url).buffer(true).parse(binaryParser);
      expect(file.status).toBe(200);
      expect(Buffer.compare(file.body as Buffer, PNG)).toBe(0);
      expect(file.headers['content-disposition']).toMatch(/^attachment; filename="proof.png"/);
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      expect(file.headers['content-security-policy']).toContain('sandbox');

      const audit = await w.db((tx) =>
        tx.auditLog.findFirst({
          where: { action: 'document.uploaded', entityId: payment.id },
          select: { entityType: true },
        }),
      );
      expect(audit?.entityType).toBe('payment');
    });

    it('rejects a file whose content does not match its declared type', async () => {
      const payment = await cleared(await soldBooking(w));
      const html = Buffer.from('<html><script>alert(1)</script></html>');
      const { ticket, complete } = await upload('owner', 'PAYMENT_PROOF', payment.id, html);
      expect(complete.status).toBe(422);
      expect(errorFields(complete)).toEqual(['file']);
      const row = await w.db((tx) =>
        tx.document.findFirstOrThrow({
          where: { id: ticket.documentId },
          select: { status: true, rejectionReason: true },
        }),
      );
      expect(row.status).toBe('REJECTED');
      expect(row.rejectionReason).toMatch(/not a valid PNG/);
      const list = await get('owner', `/documents?entityType=PAYMENT&entityId=${payment.id}`);
      expect(data<DocumentDto[]>(list)).toEqual([]);
    });

    it('rejects a file the scanner flags', async () => {
      const payment = await cleared(await soldBooking(w));
      const infected = Buffer.concat([PNG, Buffer.from(EICAR_MARKER)]);
      const { complete } = await upload('owner', 'PAYMENT_PROOF', payment.id, infected);
      expect(complete.status).toBe(422);
      expect((complete.body as { error: { message: string } }).error.message).toMatch(/malware/);
    });

    it('refuses bytes larger than declared and disallowed types', async () => {
      const payment = await cleared(await soldBooking(w));
      const ticketRes = await send('owner', 'post', '/documents/upload-url', {
        category: 'PAYMENT_PROOF',
        entityId: payment.id,
        fileName: 'proof.png',
        contentType: 'image/png',
        sizeBytes: 4,
      });
      const ticket = data<UploadTicketDto>(ticketRes);
      const tooBig = await putBytes('owner', ticket.url, PNG, 'image/png');
      expect(tooBig.status).toBe(413);
      const wrongType = await putBytes('owner', ticket.url, PNG.subarray(0, 4), 'image/jpeg');
      expect(wrongType.status).toBe(422);

      const exe = await send('owner', 'post', '/documents/upload-url', {
        category: 'PAYMENT_PROOF',
        entityId: payment.id,
        fileName: 'setup.exe',
        contentType: 'application/x-msdownload',
        sizeBytes: 10,
      });
      expect(exe.status).toBe(422);
      const renamed = await send('owner', 'post', '/documents/upload-url', {
        category: 'PAYMENT_PROOF',
        entityId: payment.id,
        fileName: 'photo.exe',
        contentType: 'image/png',
        sizeBytes: 10,
      });
      expect(renamed.status).toBe(422);
    });

    it('only the uploader can send the bytes and complete', async () => {
      const payment = await cleared(await soldBooking(w));
      const ticketRes = await send('owner', 'post', '/documents/upload-url', {
        category: 'PAYMENT_PROOF',
        entityId: payment.id,
        fileName: 'proof.png',
        contentType: 'image/png',
        sizeBytes: PNG.length,
      });
      const ticket = data<UploadTicketDto>(ticketRes);
      const put = await putBytes('accountant', ticket.url, PNG, 'image/png');
      expect(put.status).toBe(403);
      const complete = await send('accountant', 'post', `/documents/${ticket.documentId}/complete`);
      expect(complete.status).toBe(403);
    });

    it('keeps files private to the organization and the permitted roles', async () => {
      const payment = await cleared(await soldBooking(w));
      const { complete } = await upload(
        'owner',
        'PAYMENT_PROOF',
        payment.id,
        JPEG,
        'image/jpeg',
        'slip.jpg',
      );
      const doc = data<DocumentDto>(complete);

      // Another organization: nothing exists (404), whatever the id.
      expect((await get('otherOwner', `/documents/${doc.id}/download-url`)).status).toBe(404);
      expect(
        (await get('otherOwner', `/documents?entityType=PAYMENT&entityId=${payment.id}`)).status,
      ).toBe(404);
      expect((await send('otherOwner', 'delete', `/documents/${doc.id}`)).status).toBe(404);
      const foreignUpload = await send('otherOwner', 'post', '/documents/upload-url', {
        category: 'PAYMENT_PROOF',
        entityId: payment.id,
        fileName: 'x.png',
        contentType: 'image/png',
        sizeBytes: 10,
      });
      expect(foreignUpload.status).toBe(404);

      // HR has no finance or settings permission: refused at the route.
      expect((await get('hr', `/documents/${doc.id}/download-url`)).status).toBe(403);
      // The read-only role may look but not upload.
      expect((await get('reader', `/documents/${doc.id}/download-url`)).status).toBe(200);
      const readerUpload = await send('reader', 'post', '/documents/upload-url', {
        category: 'PAYMENT_PROOF',
        entityId: payment.id,
        fileName: 'x.png',
        contentType: 'image/png',
        sizeBytes: 10,
      });
      expect(readerUpload.status).toBe(403);
    });

    it('deleted files are never served again, even with a link issued before', async () => {
      const payment = await cleared(await soldBooking(w));
      const doc = data<DocumentDto>(
        (await upload('owner', 'PAYMENT_PROOF', payment.id, PNG)).complete,
      );
      const url = data<{ url: string }>(
        await get('owner', `/documents/${doc.id}/download-url`),
      ).url;
      expect((await send('owner', 'delete', `/documents/${doc.id}`)).status).toBe(204);
      expect((await request(app).get(url)).status).toBe(404);
      expect((await get('owner', `/documents/${doc.id}/download-url`)).status).toBe(404);
      const audit = await w.db((tx) =>
        tx.auditLog.count({ where: { action: 'document.deleted', entityId: payment.id } }),
      );
      expect(audit).toBe(1);
    });

    it('refuses tampered or malformed file tokens', async () => {
      const payment = await cleared(await soldBooking(w));
      const doc = data<DocumentDto>(
        (await upload('owner', 'PAYMENT_PROOF', payment.id, PNG)).complete,
      );
      const url = data<{ url: string }>(
        await get('owner', `/documents/${doc.id}/download-url`),
      ).url;
      const [payload, signature] = url.replace('/api/v1/files/', '').split('.');
      const flipped = `${payload}.${signature?.startsWith('A') ? 'B' : 'A'}${signature?.slice(1)}`;
      expect((await request(app).get(`/api/v1/files/${flipped}`)).status).toBe(404);
      expect((await request(app).get('/api/v1/files/not-a-token')).status).toBe(422);
    });
  });

  // ─── Letterhead ───────────────────────────────────────────────────────────────

  describe('organization letterhead', () => {
    it('saves with optimistic locking, validates, audits and replaces the logo', async () => {
      const first = data<OrganizationProfileDto>(await get('owner', '/profile'));
      const body = {
        addressLine: '12 MG Road',
        city: 'Pune',
        state: 'Maharashtra',
        pincode: '411001',
        phone: '+91 20 1234 5678',
        email: 'Accounts@Example.com',
        website: null,
        reraNumber: 'P52100012345',
        bankAccountName: null,
        bankName: 'HDFC Bank',
        bankAccountNumber: '50100123456789',
        bankIfsc: 'hdfc0001234',
        bankBranch: 'MG Road',
        letterFooter: 'Subject to Pune jurisdiction.',
        version: first.version,
      };
      const saved = await send('owner', 'put', '/profile', body);
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      const profile = data<OrganizationProfileDto>(saved);
      expect(profile).toMatchObject({
        bankIfsc: 'HDFC0001234',
        email: 'accounts@example.com',
        version: first.version + 1,
      });
      // A stale version loses.
      const stale = await send('owner', 'put', '/profile', body);
      expect(stale.status).toBe(409);
      expect(errorCode(stale)).toBe('VERSION_CONFLICT');
      // Validation.
      const bad = await send('owner', 'put', '/profile', {
        ...body,
        bankIfsc: 'NOTANIFSC',
        version: profile.version,
      });
      expect(bad.status).toBe(422);
      expect(errorFields(bad)).toContain('bankIfsc');
      // Letterhead settings belong to owners and admins only.
      expect((await get('accountant', '/profile')).status).toBe(403);
      expect((await send('accountant', 'put', '/profile', body)).status).toBe(403);
      expect(
        await w.db((tx) =>
          tx.auditLog.count({ where: { action: 'organization.profile_updated' } }),
        ),
      ).toBeGreaterThanOrEqual(1);

      // Logo: images only; a new logo replaces the old one.
      const webp = await send('owner', 'post', '/documents/upload-url', {
        category: 'ORGANIZATION_LOGO',
        entityId: null,
        fileName: 'logo.webp',
        contentType: 'image/webp',
        sizeBytes: 100,
      });
      expect(webp.status).toBe(422);
      const one = data<DocumentDto>(
        (await upload('owner', 'ORGANIZATION_LOGO', null, PNG, 'image/png', 'logo.png')).complete,
      );
      const two = data<DocumentDto>(
        (await upload('owner', 'ORGANIZATION_LOGO', null, JPEG, 'image/jpeg', 'logo.jpg')).complete,
      );
      const after = data<OrganizationProfileDto>(await get('owner', '/profile'));
      expect(after.logo?.id).toBe(two.id);
      expect((await get('owner', `/documents/${one.id}/download-url`)).status).toBe(404);
      const inline = data<{ url: string }>(
        await get('owner', `/documents/${two.id}/download-url?inline=true`),
      ).url;
      const shown = await request(app).get(inline);
      expect(shown.headers['content-disposition']).toMatch(/^inline;/);
      // The other organization's letterhead is untouched.
      const other = data<OrganizationProfileDto>(await get('otherOwner', '/profile'));
      expect(other.logo).toBeNull();
      expect(other.addressLine).toBeNull();
    });
  });

  // ─── Generated PDFs ───────────────────────────────────────────────────────────

  describe('receipts', () => {
    it('first copy is the ORIGINAL, later ones DUPLICATE; every copy is logged', async () => {
      const payment = await cleared(await soldBooking(w));
      const receiptNumber = payment.receipt?.receiptNumber ?? '';
      expect(receiptNumber).toMatch(/^RCT-\d{5}$/);

      const first = await getFile('accountant', `/finance/payments/${payment.id}/receipt.pdf`);
      expect(first.status).toBe(200);
      expect(first.headers['content-type']).toBe('application/pdf');
      expect(first.headers['content-disposition']).toContain(`filename="${receiptNumber}.pdf"`);
      expect(first.headers['cache-control']).toBe('private, no-store');
      expect(isPdf(first.body as Buffer)).toBe(true);

      const second = await getFile('owner', `/finance/payments/${payment.id}/receipt.pdf`);
      expect(second.headers['content-disposition']).toContain(`${receiptNumber}-duplicate.pdf`);

      const prints = await w.db((tx) =>
        tx.receiptPrint.findMany({
          where: { receipt: { paymentId: payment.id } },
          select: { copyType: true, channel: true },
          orderBy: { printedAt: 'asc' },
        }),
      );
      expect(prints).toEqual([
        { copyType: 'ORIGINAL', channel: 'DOWNLOAD' },
        { copyType: 'DUPLICATE', channel: 'DOWNLOAD' },
      ]);
      expect(
        await w.db((tx) =>
          tx.auditLog.count({ where: { action: 'receipt.printed', entityId: payment.id } }),
        ),
      ).toBe(2);
    });

    it('parallel first downloads produce exactly one ORIGINAL', async () => {
      const payment = await cleared(await soldBooking(w));
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          getFile('owner', `/finance/payments/${payment.id}/receipt.pdf`),
        ),
      );
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      const copies = await w.db((tx) =>
        tx.receiptPrint.groupBy({
          by: ['copyType'],
          where: { receipt: { paymentId: payment.id } },
          _count: true,
        }),
      );
      const count = Object.fromEntries(copies.map((c) => [c.copyType, c._count]));
      expect(count).toEqual({ ORIGINAL: 1, DUPLICATE: 4 });
    });

    it('needs a receipt (cleared payment) and the payment project permissions', async () => {
      const booking = await soldBooking(w);
      const cheque = await withCsrf(request(app).post('/api/v1/organization/finance/payments'))
        .set(TEST_USER_HEADER, w.users.owner)
        .set('X-Organization-Id', w.orgId)
        .set('Idempotency-Key', randomUUID())
        .send({
          bookingId: booking.id,
          amount: '50000',
          mode: 'CHEQUE',
          referenceNumber: '000123',
          bankName: 'SBI',
          paymentDate: '2026-12-20',
          depositAccountId: bank.id,
        });
      const pending = data<PaymentDto>(cheque);
      expect(pending.status).toBe('RECORDED');
      const noReceipt = await get('owner', `/finance/payments/${pending.id}/receipt.pdf`);
      expect(noReceipt.status).toBe(422);
      expect(errorCode(noReceipt)).toBe('INVALID_STATE');

      const payment = await cleared(booking);
      expect((await get('hr', `/finance/payments/${payment.id}/receipt.pdf`)).status).toBe(403);
      expect((await get('otherOwner', `/finance/payments/${payment.id}/receipt.pdf`)).status).toBe(
        404,
      );
      expect((await get('owner', `/finance/payments/${randomUUID()}/receipt.pdf`)).status).toBe(
        404,
      );
    });

    it('a bounced payment still prints its receipt, marked void, but is never emailed', async () => {
      const payment = await cleared(await soldBooking(w));
      const bounced = await send('owner', 'post', `/finance/payments/${payment.id}/bounce`, {
        bouncedDate: '2026-12-24',
        version: payment.version,
        reason: 'Insufficient funds',
      });
      expect(bounced.status, JSON.stringify(bounced.body)).toBe(200);
      const pdf = await getFile('owner', `/finance/payments/${payment.id}/receipt.pdf`);
      expect(pdf.status).toBe(200);
      const emailed = await send('owner', 'post', `/finance/payments/${payment.id}/receipt/email`, {
        to: 'buyer@example.com',
      });
      expect(emailed.status).toBe(422);
    });

    it('emails the PDF; the address itself never reaches the audit log', async () => {
      const payment = await cleared(await soldBooking(w));
      // The test customers have no email on file.
      const missing = await send(
        'accountant',
        'post',
        `/finance/payments/${payment.id}/receipt/email`,
        {
          to: null,
        },
      );
      expect(missing.status).toBe(422);
      expect(errorFields(missing)).toEqual(['to']);

      mail.clear();
      const sent = await send(
        'accountant',
        'post',
        `/finance/payments/${payment.id}/receipt/email`,
        {
          to: 'Buyer@Example.com',
        },
      );
      expect(sent.status, JSON.stringify(sent.body)).toBe(204);
      expect(mail.sent).toHaveLength(1);
      const message = mail.sent[0];
      expect(message?.to).toBe('buyer@example.com');
      expect(message?.attachments?.[0]?.contentType).toBe('application/pdf');
      expect(isPdf(message?.attachments?.[0]?.content ?? Buffer.alloc(0))).toBe(true);

      const audit = await w.db((tx) =>
        tx.auditLog.findFirstOrThrow({
          where: { action: 'receipt.emailed', entityId: payment.id },
          select: { after: true },
        }),
      );
      expect(JSON.stringify(audit.after)).not.toContain('example.com');
      expect(audit.after).toMatchObject({ copyType: 'ORIGINAL', recipient: 'Other address' });

      // Emailing needs finance.receipt.issue (the read-only role has view only).
      const reader = await send('reader', 'post', `/finance/payments/${payment.id}/receipt/email`, {
        to: 'x@example.com',
      });
      expect(reader.status).toBe(403);
    });
  });

  describe('demand letters, allotment letters and booking forms', () => {
    it('demand letters exist for issued demands only', async () => {
      const booking = await soldBooking(w);
      const created = await send('owner', 'post', '/finance/invoices', {
        bookingId: booking.id,
        scheduleItemIds: [booking.schedule[0]?.id],
        dueDate: '2027-01-15',
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const draft = data<InvoiceDto>(created);
      const early = await get('owner', `/finance/invoices/${draft.id}/demand-letter.pdf`);
      expect(early.status).toBe(422);

      const issued = data<InvoiceDto>(
        await send('owner', 'post', `/finance/invoices/${draft.id}/issue`, {
          version: draft.version,
        }),
      );
      const pdf = await getFile('accountant', `/finance/invoices/${draft.id}/demand-letter.pdf`);
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-disposition']).toContain(`${issued.invoiceNumber ?? ''}.pdf`);
      expect(isPdf(pdf.body as Buffer)).toBe(true);
      expect(
        (await get('otherOwner', `/finance/invoices/${draft.id}/demand-letter.pdf`)).status,
      ).toBe(404);
      expect((await get('hr', `/finance/invoices/${draft.id}/demand-letter.pdf`)).status).toBe(403);
    });

    it('allotment letters need a sold booking; booking forms any real booking', async () => {
      const sold = await soldBooking(w);
      const letter = await getFile('owner', `/bookings/${sold.id}/allotment-letter.pdf`);
      expect(letter.status).toBe(200);
      expect(letter.headers['content-disposition']).toContain(
        `allotment-letter-${sold.bookingNumber}.pdf`,
      );
      expect(isPdf(letter.body as Buffer)).toBe(true);

      const held = await holdUnit(w, 'owner', w.nextUnit('p1'));
      expect((await get('owner', `/bookings/${held.id}/allotment-letter.pdf`)).status).toBe(422);
      const form = await getFile('owner', `/bookings/${held.id}/booking-form.pdf`);
      expect(form.status).toBe(200);
      expect(isPdf(form.body as Buffer)).toBe(true);

      // A hold past its time expires lazily and then has no booking form.
      const late = await holdUnit(w, 'owner', w.nextUnit('p1'));
      await w.db((tx) =>
        tx.booking.update({
          where: { id: late.id },
          data: { holdExpiresAt: new Date(Date.now() - 60_000) },
        }),
      );
      const expired = await get('owner', `/bookings/${late.id}/booking-form.pdf`);
      expect(expired.status).toBe(422);
      expect(
        (
          await w.db((tx) =>
            tx.booking.findFirstOrThrow({ where: { id: late.id }, select: { status: true } }),
          )
        ).status,
      ).toBe('EXPIRED');

      // Access follows the booking's project and organization.
      expect((await get('otherOwner', `/bookings/${sold.id}/booking-form.pdf`)).status).toBe(404);
      expect((await get('hr', `/bookings/${sold.id}/allotment-letter.pdf`)).status).toBe(403);
    });

    it('prints the uploaded logo on letters', async () => {
      // A real PNG (1×1) so pdfmake can embed it.
      const realPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      );
      const logo = await upload(
        'owner',
        'ORGANIZATION_LOGO',
        null,
        realPng,
        'image/png',
        'logo.png',
      );
      expect(logo.complete.status).toBe(200);
      const sold = await soldBooking(w);
      const withLogo = await getFile('owner', `/bookings/${sold.id}/allotment-letter.pdf`);
      expect(withLogo.status).toBe(200);
      // An embedded image shows up as an image XObject in the PDF.
      expect((withLogo.body as Buffer).includes('/Subtype /Image')).toBe(true);
    });
  });
});
