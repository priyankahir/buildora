import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import type { DocumentDto, InvoiceDto, OrganizationProfileDto, PaymentDto } from '@buildora/shared';
import {
  BookingDetail,
  hasAllotmentLetter,
  hasBookingForm,
} from '@/features/bookings/booking-detail';
import { BookingAccountCard } from '@/features/finance/booking-account-card';
import { InvoiceDetail } from '@/features/finance/invoice-detail';
import { PaymentDetail } from '@/features/finance/payment-detail';
import {
  BOOKING_ID,
  INVOICE_ID,
  PAYMENT_ID,
  apiError,
  confirmedBooking,
  json,
  payment,
  renderWithProviders,
  statement,
  workspaceWith,
  type FetchMock,
} from '@/features/finance/__tests__/fixtures';
import { ProfileSettings } from '@/features/settings/profile-settings';
import { SettingsNav } from '@/features/settings/settings-nav';
import { expectNoA11yViolations } from '@/test/a11y';
import { AttachmentList } from '../attachment-list';
import type * as FilesModule from '../files';
import { formatFileSize, inlineUrl, isSafeFileUrl, openDownloadUrl, saveBlob } from '../files';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/o/sunrise-builders/settings/profile',
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../files', async (importOriginal) => ({
  ...(await importOriginal<typeof FilesModule>()),
  saveBlob: vi.fn(),
  openDownloadUrl: vi.fn(),
}));

const DOC_ID = '01900000-0000-7000-8000-0000000000d7';
const NEW_DOC_ID = '01900000-0000-7000-8000-0000000000d8';
const LOGO_ID = '01900000-0000-7000-8000-0000000000d9';

const proof: DocumentDto = {
  id: DOC_ID,
  entityType: 'PAYMENT',
  entityId: PAYMENT_ID,
  category: 'PAYMENT_PROOF',
  fileName: 'cheque.jpg',
  contentType: 'image/jpeg',
  sizeBytes: 48_000,
  status: 'AVAILABLE',
  rejectionReason: null,
  uploadedBy: { id: 'm1', name: 'Priya Shah' },
  createdAt: '2026-12-28T06:00:00.000Z',
};

const clearedPayment: PaymentDto = {
  ...payment,
  status: 'CLEARED',
  clearedDate: '2026-12-28',
  receiptNumber: 'RCT-00001',
  receipt: {
    id: '01900000-0000-7000-8000-0000000000e9',
    receiptNumber: 'RCT-00001',
    issuedAt: '2026-12-28T06:00:00.000Z',
  },
};

const emptyProfile: OrganizationProfileDto = {
  addressLine: null,
  city: null,
  state: null,
  pincode: null,
  phone: null,
  email: null,
  website: null,
  reraNumber: null,
  bankAccountName: null,
  bankName: null,
  bankAccountNumber: null,
  bankIfsc: null,
  bankBranch: null,
  letterFooter: null,
  logo: null,
  version: 0,
};

const fetchMock: FetchMock = vi.fn();
const pathOf = (url: string) => new URL(url, 'http://buildora.test').pathname;
const headersOf = (init: RequestInit | undefined) =>
  (init?.headers ?? {}) as Record<string, string>;
const callsTo = (method: string, suffix: string) =>
  fetchMock.mock.calls.filter(
    ([url, init]) => (init?.method ?? 'GET') === method && pathOf(url).endsWith(suffix),
  );
const bodyOf = (init: RequestInit | undefined) => JSON.parse(init?.body as string) as unknown;
const pdf = (name: string) =>
  Promise.resolve(
    new Response('%PDF-1.7', {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${name}"`,
      },
    }),
  );

let docs: DocumentDto[] = [];
let currentPayment: PaymentDto = clearedPayment;
type Handler = (url: string, init?: RequestInit) => Promise<Response> | undefined;
let override: Handler = () => undefined;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  document.cookie = 'bld_csrf=t; path=/';
  fetchMock.mockReset();
  vi.mocked(saveBlob).mockReset();
  vi.mocked(openDownloadUrl).mockReset();
  vi.mocked(toast.error).mockReset();
  vi.mocked(toast.success).mockReset();
  docs = [];
  currentPayment = clearedPayment;
  override = () => undefined;
  fetchMock.mockImplementation((url, init) => {
    const custom = override(url, init);
    if (custom) return custom;
    const path = pathOf(url);
    const method = init?.method ?? 'GET';
    if (path.endsWith('/organization/documents') && method === 'GET') return json({ data: docs });
    if (path.endsWith(`/documents/${DOC_ID}/download-url`)) {
      return json({ data: { url: '/api/v1/files/tok', expiresAt: '2026-12-30T06:05:00Z' } });
    }
    if (path.endsWith(`/documents/${DOC_ID}`) && method === 'DELETE') {
      docs = [];
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (path.endsWith(`/finance/payments/${PAYMENT_ID}/receipt.pdf`)) return pdf('RCT-00001.pdf');
    if (path.endsWith(`/finance/payments/${PAYMENT_ID}/receipt/email`)) {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (path.endsWith(`/finance/payments/${PAYMENT_ID}`)) return json({ data: currentPayment });
    if (path.endsWith(`/finance/bookings/${BOOKING_ID}/statement`)) {
      return json({ data: statement });
    }
    return apiError(404, 'NOT_FOUND');
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const renderProofs = (canManage = true) =>
  renderWithProviders(
    <AttachmentList
      title="Proof of payment"
      category="PAYMENT_PROOF"
      entityId={PAYMENT_ID}
      canView
      canManage={canManage}
    />,
  );

/** Ticket → bytes → complete handlers for one upload. */
function uploadFlow(ticket: object, complete: () => Promise<Response>) {
  override = (url) => {
    const path = pathOf(url);
    if (path.endsWith('/documents/upload-url')) return json({ data: ticket }, 201);
    if (path.endsWith(`/documents/${NEW_DOC_ID}/content`)) {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (url.startsWith('https://bucket.s3.example.com')) {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (path.endsWith(`/documents/${NEW_DOC_ID}/complete`)) return complete();
    return undefined;
  };
}

const uploaded: DocumentDto = { ...proof, id: NEW_DOC_ID, fileName: 'slip.png' };
const pngFile = () => new File(['png-bytes'], 'slip.png', { type: 'image/png' });

describe('file helpers', () => {
  it('formats sizes, builds preview links and refuses odd download links', () => {
    expect(formatFileSize(532)).toBe('532 B');
    expect(formatFileSize(48_000)).toBe('47 KB');
    expect(formatFileSize(3_500_000)).toBe('3.3 MB');
    expect(inlineUrl('/api/v1/files/tok')).toBe('/api/v1/files/tok?inline=1');
    expect(inlineUrl('/api/v1/files/tok?a=1')).toBe('/api/v1/files/tok?a=1&inline=1');
    // A presigned storage URL is signed as a whole: never changed.
    expect(inlineUrl('https://s3.example.com/x?X-Amz-Signature=s')).toBe(
      'https://s3.example.com/x?X-Amz-Signature=s',
    );
    expect(isSafeFileUrl('/api/v1/files/tok')).toBe(true);
    expect(isSafeFileUrl('https://s3.example.com/x')).toBe(true);
    expect(isSafeFileUrl('//evil.example/x')).toBe(false);
    expect(isSafeFileUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('attachment list', { timeout: 20_000 }, () => {
  it('lists files with size, uploader and date, and downloads through a signed link', async () => {
    docs = [proof];
    const user = userEvent.setup();
    const { container } = renderProofs();
    const section = await screen.findByRole('region', { name: 'Proof of payment' });
    expect(await within(section).findByText('cheque.jpg')).toBeInTheDocument();
    expect(within(section).getByText(/47 KB · Priya Shah · 28 Dec 2026/)).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: 'Download cheque.jpg' }));
    await waitFor(() => {
      expect(openDownloadUrl).toHaveBeenCalledWith('/api/v1/files/tok');
    });
    const list = callsTo('GET', '/organization/documents')[0]!;
    const params = new URL(list[0], 'http://buildora.test').searchParams;
    expect(params.get('entityType')).toBe('PAYMENT');
    expect(params.get('entityId')).toBe(PAYMENT_ID);
    expect(params.get('category')).toBe('PAYMENT_PROOF');
    await expectNoA11yViolations(container);
  });

  it('shows an empty state', async () => {
    renderProofs();
    expect(await screen.findByText('No files attached yet.')).toBeInTheDocument();
  });

  it('uploads through the API (api-put) with CSRF and the declared type, then completes', async () => {
    uploadFlow(
      {
        documentId: NEW_DOC_ID,
        method: 'api-put',
        url: `/api/v1/organization/documents/${NEW_DOC_ID}/content`,
        expiresAt: '2026-12-30T06:15:00Z',
      },
      () => {
        docs = [uploaded];
        return json({ data: uploaded });
      },
    );
    const user = userEvent.setup();
    renderProofs();
    await screen.findByText('No files attached yet.');
    const file = pngFile();
    await user.upload(screen.getByLabelText(/Choose a file to upload/), file);
    expect(await screen.findByText('slip.png')).toBeInTheDocument();

    const [ticketCall] = callsTo('POST', '/documents/upload-url');
    expect(bodyOf(ticketCall![1])).toEqual({
      category: 'PAYMENT_PROOF',
      entityId: PAYMENT_ID,
      fileName: 'slip.png',
      contentType: 'image/png',
      sizeBytes: file.size,
    });
    const [put] = callsTo('PUT', `/documents/${NEW_DOC_ID}/content`);
    expect(put![0]).toBe(`/api/v1/organization/documents/${NEW_DOC_ID}/content`);
    expect(put![1]?.body).toBe(file);
    expect(put![1]?.credentials).toBe('same-origin');
    expect(headersOf(put![1])['Content-Type']).toBe('image/png');
    expect(headersOf(put![1])['X-CSRF-Token']).toBe('t');
    expect(headersOf(put![1])['X-Organization-Id']).toBeTruthy();
    expect(callsTo('POST', `/documents/${NEW_DOC_ID}/complete`)).toHaveLength(1);
    expect(toast.success).toHaveBeenCalledWith('slip.png uploaded');
  });

  it('uploads straight to S3 (s3-post) with the fields first and no credentials or API headers', async () => {
    uploadFlow(
      {
        documentId: NEW_DOC_ID,
        method: 's3-post',
        url: 'https://bucket.s3.example.com/',
        fields: { key: 'org/doc', Policy: 'p', 'X-Amz-Signature': 's' },
        expiresAt: '2026-12-30T06:15:00Z',
      },
      () => json({ data: uploaded }),
    );
    const user = userEvent.setup();
    renderProofs();
    await screen.findByText('No files attached yet.');
    const file = pngFile();
    await user.upload(screen.getByLabelText(/Choose a file to upload/), file);
    await waitFor(() => {
      expect(callsTo('POST', `/documents/${NEW_DOC_ID}/complete`)).toHaveLength(1);
    });
    const s3 = fetchMock.mock.calls.find(([url]) => url === 'https://bucket.s3.example.com/')!;
    const init = s3[1]!;
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.headers).toBeUndefined();
    const form = init.body as FormData;
    expect([...form.keys()]).toEqual(['key', 'Policy', 'X-Amz-Signature', 'file']);
    expect(form.get('key')).toBe('org/doc');
    expect(form.get('file')).toBeInstanceOf(File);
    expect((form.get('file') as File).name).toBe('slip.png');
  });

  it('refuses a file locally (checkUpload) without any request', async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderProofs();
    await screen.findByText('No files attached yet.');
    const callsBefore = fetchMock.mock.calls.length;
    await user.upload(
      screen.getByLabelText(/Choose a file to upload/),
      new File(['gif'], 'photo.gif', { type: 'image/gif' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/This file type is not allowed/);
    const big = new File(['x'], 'big.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    await user.upload(screen.getByLabelText(/Choose a file to upload/), big);
    expect(await screen.findByRole('alert')).toHaveTextContent(/too large \(maximum 10 MB\)/);
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  it('shows the server reason when the file is rejected on completion', async () => {
    uploadFlow(
      {
        documentId: NEW_DOC_ID,
        method: 'api-put',
        url: `/api/v1/organization/documents/${NEW_DOC_ID}/content`,
        expiresAt: '2026-12-30T06:15:00Z',
      },
      () =>
        json(
          {
            error: {
              code: 'FILE_REJECTED',
              message: 'The file content does not match its type.',
            },
          },
          422,
        ),
    );
    const user = userEvent.setup();
    renderProofs();
    await screen.findByText('No files attached yet.');
    await user.upload(screen.getByLabelText(/Choose a file to upload/), pngFile());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The file content does not match its type.',
    );
  });

  it('deletes a file only after the confirmation dialog', async () => {
    docs = [proof];
    const user = userEvent.setup();
    renderProofs();
    await user.click(await screen.findByRole('button', { name: 'Delete cheque.jpg' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete this file?' });
    expect(callsTo('DELETE', `/documents/${DOC_ID}`)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Delete file' }));
    await waitFor(() => {
      expect(callsTo('DELETE', `/documents/${DOC_ID}`)).toHaveLength(1);
    });
    const [del] = callsTo('DELETE', `/documents/${DOC_ID}`);
    expect(headersOf(del![1])['X-CSRF-Token']).toBe('t');
    expect(await screen.findByText('No files attached yet.')).toBeInTheDocument();
  });
});

describe('payment documents', { timeout: 20_000 }, () => {
  it('shows proof of payment, receipt download and email to a finance manager', async () => {
    docs = [proof];
    const user = userEvent.setup();
    const { container } = renderWithProviders(<PaymentDetail paymentId={PAYMENT_ID} />);
    const section = await screen.findByRole('region', { name: 'Proof of payment' });
    expect(
      within(section).getByText(
        'Cheque photo, UPI screenshot or deposit slip — supporting evidence, not the receipt.',
      ),
    ).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Upload file' })).toBeInTheDocument();
    await within(section).findByText('cheque.jpg');
    await expectNoA11yViolations(container);

    await user.click(screen.getByRole('button', { name: 'Download receipt' }));
    await waitFor(() => {
      expect(saveBlob).toHaveBeenCalledTimes(1);
    });
    const [blob, name] = vi.mocked(saveBlob).mock.calls[0]!;
    expect(name).toBe('RCT-00001.pdf');
    expect(await blob.text()).toBe('%PDF-1.7');
  });

  it('emails the receipt to the customer on file when the address is left blank', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PaymentDetail paymentId={PAYMENT_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Email receipt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Email receipt RCT-00001' });
    await user.click(within(dialog).getByRole('button', { name: 'Send receipt' }));
    await waitFor(() => {
      expect(callsTo('POST', '/receipt/email')).toHaveLength(1);
    });
    expect(bodyOf(callsTo('POST', '/receipt/email')[0]![1])).toEqual({ to: null });
    expect(toast.success).toHaveBeenCalledWith('Receipt sent');
  });

  it('sends an explicit address, and shows the API refusal', async () => {
    override = (url) =>
      pathOf(url).endsWith('/receipt/email')
        ? json(
            { error: { code: 'INVALID_STATE', message: 'The customer has no email address.' } },
            422,
          )
        : undefined;
    const user = userEvent.setup();
    renderWithProviders(<PaymentDetail paymentId={PAYMENT_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Email receipt' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Send to/), 'Accounts@Example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Send receipt' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The customer has no email address.',
    );
    expect(bodyOf(callsTo('POST', '/receipt/email')[0]![1])).toEqual({
      to: 'accounts@example.com',
    });
  });

  it('hides upload, delete and email without the rights, and everything without view', async () => {
    docs = [proof];
    const viewer = renderWithProviders(<PaymentDetail paymentId={PAYMENT_ID} />, {
      workspace: workspaceWith(['finance.payment.view']),
    });
    const section = await screen.findByRole('region', { name: 'Proof of payment' });
    await within(section).findByText('cheque.jpg');
    expect(within(section).queryByRole('button', { name: 'Upload file' })).toBeNull();
    expect(within(section).queryByRole('button', { name: 'Delete cheque.jpg' })).toBeNull();
    expect(within(section).getByRole('button', { name: 'Download cheque.jpg' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Download receipt' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Email receipt' })).toBeNull();
    viewer.unmount();

    // A payment without a receipt (still waiting for the bank): no receipt buttons.
    currentPayment = payment;
    renderWithProviders(<PaymentDetail paymentId={PAYMENT_ID} />);
    await screen.findByRole('region', { name: 'Proof of payment' });
    expect(screen.queryByRole('button', { name: 'Download receipt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Email receipt' })).toBeNull();
  });

  it('offers a receipt download per payment on the booking account card', async () => {
    override = (url) =>
      pathOf(url).endsWith('/receipt.pdf')
        ? json({ error: { code: 'INVALID_STATE', message: 'This payment has no receipt.' } }, 422)
        : undefined;
    const user = userEvent.setup();
    renderWithProviders(<BookingAccountCard booking={confirmedBooking} />);
    const button = await screen.findByRole('button', { name: 'Download receipt RCT-00001' });
    await user.click(button);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('This payment has no receipt.');
    });
    expect(saveBlob).not.toHaveBeenCalled();
  });
});

describe('demand and booking letters', { timeout: 20_000 }, () => {
  it('downloads the demand letter of an issued demand', async () => {
    const invoice: InvoiceDto = {
      ...statement.invoices[0]!,
      subtotal: '500000.00',
      gstAmount: '25000.00',
      notes: null,
      cancelReason: null,
      cancelledAt: null,
      items: [],
      allocations: [],
      createdBy: { id: 'm1', name: 'Priya Shah' },
      issuedBy: null,
      version: 1,
    };
    override = (url) => {
      const path = pathOf(url);
      if (path.endsWith(`/invoices/${INVOICE_ID}/demand-letter.pdf`)) return pdf('DN-00001.pdf');
      if (path.endsWith(`/invoices/${INVOICE_ID}`)) return json({ data: invoice });
      return undefined;
    };
    const user = userEvent.setup();
    renderWithProviders(<InvoiceDetail invoiceId={INVOICE_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Download demand letter' }));
    await waitFor(() => {
      expect(saveBlob).toHaveBeenCalledWith(expect.anything(), 'DN-00001.pdf');
    });
  });

  it('offers the allotment letter and booking form on a sold booking', async () => {
    override = (url) => {
      const path = pathOf(url);
      if (path.endsWith(`/bookings/${BOOKING_ID}/allotment-letter.pdf`)) {
        return pdf('Allotment BKG-00001.pdf');
      }
      if (path.endsWith(`/bookings/${BOOKING_ID}`)) return json({ data: confirmedBooking });
      return undefined;
    };
    const user = userEvent.setup();
    renderWithProviders(<BookingDetail bookingId={BOOKING_ID} />);
    expect(await screen.findByRole('button', { name: 'Download booking form' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Download allotment letter' }));
    await waitFor(() => {
      expect(saveBlob).toHaveBeenCalledWith(expect.anything(), 'Allotment BKG-00001.pdf');
    });
  });

  it('knows which bookings have which letters', () => {
    expect(hasAllotmentLetter('CONFIRMED')).toBe(true);
    expect(hasAllotmentLetter('REGISTERED')).toBe(true);
    expect(hasAllotmentLetter('ON_HOLD')).toBe(false);
    expect(hasAllotmentLetter('CANCELLED')).toBe(false);
    expect(hasBookingForm({ status: 'ON_HOLD', confirmedAt: null })).toBe(true);
    expect(hasBookingForm({ status: 'EXPIRED', confirmedAt: null })).toBe(false);
    expect(hasBookingForm({ status: 'CANCELLED', confirmedAt: null })).toBe(false);
    expect(hasBookingForm({ status: 'CANCELLED', confirmedAt: '2026-12-01T00:00:00Z' })).toBe(true);
  });
});

describe('letterhead & bank details', { timeout: 20_000 }, () => {
  let profile: OrganizationProfileDto;
  let putResponses: (() => Promise<Response>)[];

  beforeEach(() => {
    profile = { ...emptyProfile, city: 'Ahmedabad', version: 3 };
    putResponses = [];
    override = (url, init) => {
      const path = pathOf(url);
      if (path.endsWith('/organization/profile')) {
        if (init?.method === 'PUT') {
          const next = putResponses.shift();
          if (next) return next();
          const body = bodyOf(init) as OrganizationProfileDto;
          profile = { ...profile, ...body, version: body.version + 1 };
          return json({ data: profile });
        }
        return json({ data: profile });
      }
      if (path.endsWith(`/documents/${LOGO_ID}/download-url`)) {
        return json({ data: { url: '/api/v1/files/logo-token', expiresAt: '2026-12-30T06:05Z' } });
      }
      return undefined;
    };
  });

  it('saves the profile with its version (IFSC upper-cased by the shared schema)', async () => {
    const user = userEvent.setup();
    const { container } = renderWithProviders(<ProfileSettings />);
    const city = await screen.findByLabelText('City');
    expect(city).toHaveValue('Ahmedabad');
    await user.type(screen.getByLabelText('IFSC'), 'hdfc0001234');
    await user.type(screen.getByLabelText('PIN code'), '380015');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(callsTo('PUT', '/organization/profile')).toHaveLength(1);
    });
    expect(bodyOf(callsTo('PUT', '/organization/profile')[0]![1])).toMatchObject({
      city: 'Ahmedabad',
      bankIfsc: 'HDFC0001234',
      pincode: '380015',
      addressLine: null,
      version: 3,
    });
    expect(toast.success).toHaveBeenCalledWith('Letterhead saved');
    await expectNoA11yViolations(container);
  });

  it('validates fields before sending', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ProfileSettings />);
    await user.type(await screen.findByLabelText('PIN code'), '12');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter a 6-digit PIN code')).toBeInTheDocument();
    expect(callsTo('PUT', '/organization/profile')).toHaveLength(0);
  });

  it('explains a version conflict and reloads the latest details', async () => {
    putResponses = [
      () => {
        profile = { ...profile, city: 'Surat', version: 4 };
        return json({ error: { code: 'VERSION_CONFLICT', message: 'Changed' } }, 409);
      },
    ];
    const user = userEvent.setup();
    renderWithProviders(<ProfileSettings />);
    await user.type(await screen.findByLabelText('State'), 'Gujarat');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Someone else saved these details/);
    await waitFor(() => {
      expect(screen.getByLabelText('City')).toHaveValue('Surat');
    });
  });

  it('shows the logo preview and asks before removing it', async () => {
    profile = { ...profile, logo: { ...proof, id: LOGO_ID, category: 'ORGANIZATION_LOGO' } };
    override = ((base) => (url: string, init?: RequestInit) => {
      if (pathOf(url).endsWith(`/documents/${LOGO_ID}`) && init?.method === 'DELETE') {
        profile = { ...profile, logo: null };
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return base(url, init);
    })(override);
    const user = userEvent.setup();
    renderWithProviders(<ProfileSettings />);
    const img = await screen.findByRole('img', { name: 'Sunrise Builders logo' });
    expect(img).toHaveAttribute('src', '/api/v1/files/logo-token?inline=1');
    expect(screen.queryByRole('button', { name: 'Upload logo' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Remove logo' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove the logo?' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove logo' }));
    expect(await screen.findByRole('button', { name: 'Upload logo' })).toBeInTheDocument();
    expect(screen.getByText('No logo')).toBeInTheDocument();
  });

  it('refuses a WebP or oversized logo before uploading', async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderWithProviders(<ProfileSettings />);
    await screen.findByRole('button', { name: 'Upload logo' });
    await user.upload(
      screen.getByLabelText(/Choose a file to upload/),
      new File(['w'], 'logo.webp', { type: 'image/webp' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Use JPG, JPEG, PNG.');
    expect(callsTo('POST', '/documents/upload-url')).toHaveLength(0);
  });

  it('is read-only for members who may only view settings', async () => {
    renderWithProviders(<ProfileSettings />, { workspace: workspaceWith(['org.settings.view']) });
    expect(await screen.findByLabelText('City')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload logo' })).toBeNull();
    expect(screen.getByText(/Only members who can manage settings/)).toBeInTheDocument();
  });
});

describe('settings navigation', () => {
  it('shows "Letterhead & bank details" only with org.settings.view', () => {
    const allowed = renderWithProviders(<SettingsNav />, {
      workspace: workspaceWith(['org.settings.view']),
    });
    expect(screen.getByRole('link', { name: 'Letterhead & bank details' })).toHaveAttribute(
      'href',
      '/o/sunrise-builders/settings/profile',
    );
    expect(screen.getByRole('link', { name: 'Letterhead & bank details' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    allowed.unmount();
    renderWithProviders(<SettingsNav />, { workspace: workspaceWith(['org.member.view']) });
    expect(screen.queryByRole('link', { name: 'Letterhead & bank details' })).toBeNull();
  });
});
