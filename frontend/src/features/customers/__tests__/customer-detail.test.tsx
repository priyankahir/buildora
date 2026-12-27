import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomerDetailDto } from '@buildora/shared';
import { expectNoA11yViolations } from '@/test/a11y';
import { CustomerDetail } from '../customer-detail';
import { PAN_REVEAL_SECONDS, kycPayload } from '../kyc-card';
import {
  CUSTOMER_ID,
  FULL_PAN,
  SALES_EXECUTIVE,
  apiError,
  calls,
  customerDetail,
  json,
  kyc,
  renderWithProviders,
  type FetchMock,
} from './fixtures';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/o/sunrise-builders/customers/${CUSTOMER_ID}`,
}));

const DETAIL_PATH = `/customers/${CUSTOMER_ID}`;

describe('customer detail', () => {
  const fetchMock: FetchMock = vi.fn();
  let detail: CustomerDetailDto = customerDetail;

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    detail = customerDetail;
    fetchMock.mockReset();
    fetchMock.mockImplementation((url, init) => {
      const path = new URL(url, 'http://buildora.test').pathname;
      const method = init?.method ?? 'GET';
      if (path.endsWith('/kyc/reveal') && method === 'POST')
        return json({ data: { pan: FULL_PAN } });
      if (path.endsWith('/kyc/decision') && method === 'POST') {
        return json({ data: { ...kyc, status: 'REJECTED', version: kyc.version + 1 } });
      }
      if (path.endsWith('/kyc') && method === 'PUT') return json({ data: kyc });
      if (path.endsWith(`/customers/${CUSTOMER_ID}`) && method === 'GET')
        return json({ data: detail });
      return apiError(404, 'NOT_FOUND');
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const revealCalls = () => calls(fetchMock).filter((c) => c.path.endsWith('/kyc/reveal'));

  it('shows the profile, masked KYC and linked leads accessibly', async () => {
    const { container } = renderWithProviders(<CustomerDetail customerId={CUSTOMER_ID} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Ravi Patel' }),
    ).toBeInTheDocument();
    expect(screen.getByText('XXXXXX234F')).toBeInTheDocument();
    expect(screen.getByText('XXXX-XXXX-9012')).toBeInTheDocument();
    expect(screen.getByText('Only the last 4 digits are stored.')).toBeInTheDocument();
    // Date of birth is a calendar date: never shifted by the time zone.
    expect(screen.getByText('14 May 1990')).toBeInTheDocument();
    // Lead links only where the member may open the lead.
    expect(screen.getByRole('link', { name: 'Ravi Patel' })).toHaveAttribute(
      'href',
      '/o/sunrise-builders/crm/leads/01900000-0000-7000-8000-0000000000l1',
    );
    expect(screen.queryByRole('link', { name: 'Ravi P.' })).not.toBeInTheDocument();
    expect(screen.getByText('Ravi P.')).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('reveals the full PAN only after confirmation, then hides it again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { queryClient } = renderWithProviders(<CustomerDetail customerId={CUSTOMER_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Show full PAN' }));

    const confirm = await screen.findByRole('alertdialog', { name: 'Show the full PAN?' });
    expect(within(confirm).getByText(/recorded in the audit log/)).toBeInTheDocument();
    expect(revealCalls()).toHaveLength(0);

    await user.click(within(confirm).getByRole('button', { name: 'Show PAN' }));
    expect(await screen.findByText(FULL_PAN)).toBeInTheDocument();
    expect(revealCalls()).toEqual([expect.objectContaining({ method: 'POST' })]);
    expect(screen.queryByText('XXXXXX234F')).not.toBeInTheDocument();
    // The toggle keeps focus and now hides the value.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Hide PAN' })).toHaveFocus();
    });

    // Never kept by React Query: not in the query cache, and the mutation is dropped.
    const queries = JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    );
    expect(queries).not.toContain(FULL_PAN);
    await waitFor(() => {
      const mutations = JSON.stringify(
        queryClient
          .getMutationCache()
          .getAll()
          .map((m) => m.state.data),
      );
      expect(mutations).not.toContain(FULL_PAN);
    });

    act(() => {
      vi.advanceTimersByTime(PAN_REVEAL_SECONDS * 1000);
    });
    expect(screen.queryByText(FULL_PAN)).not.toBeInTheDocument();
    expect(screen.getByText('XXXXXX234F')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show full PAN' })).toBeInTheDocument();
  });

  it('hides the PAN at once with "Hide PAN" and asks again for the next reveal', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CustomerDetail customerId={CUSTOMER_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Show full PAN' }));
    await user.click(await screen.findByRole('button', { name: 'Show PAN' }));
    await user.click(await screen.findByRole('button', { name: 'Hide PAN' }));
    expect(screen.queryByText(FULL_PAN)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show full PAN' }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Show the full PAN?' }),
    ).toBeInTheDocument();
    expect(revealCalls()).toHaveLength(1);
  });

  it('offers no reveal (and no verify/reject) without customer.kyc.view', async () => {
    renderWithProviders(<CustomerDetail customerId={CUSTOMER_ID} />, {
      workspace: SALES_EXECUTIVE,
    });
    expect(await screen.findByText('XXXXXX234F')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show full PAN' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Verify/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reject/ })).not.toBeInTheDocument();
    // customer.edit is enough to record numbers and edit the profile.
    expect(screen.getByRole('button', { name: /Update KYC/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Edit/ })).toBeInTheDocument();
  });

  it('requires a reason to reject the KYC', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CustomerDetail customerId={CUSTOMER_ID} />);
    await user.click(await screen.findByRole('button', { name: /Reject/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject KYC' });

    await user.click(within(dialog).getByRole('button', { name: 'Reject KYC' }));
    expect(await within(dialog).findByText('Give a reason for rejecting')).toBeInTheDocument();
    expect(calls(fetchMock).some((c) => c.path.endsWith('/kyc/decision'))).toBe(false);

    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'PAN name mismatch');
    await user.click(within(dialog).getByRole('button', { name: 'Reject KYC' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Reject KYC' })).not.toBeInTheDocument();
    });
    const decision = calls(fetchMock).find((c) => c.path.endsWith('/kyc/decision'));
    expect(decision?.body).toEqual({
      decision: 'REJECTED',
      reason: 'PAN name mismatch',
      version: kyc.version,
    });
  });

  it('makes an archived customer read-only', async () => {
    detail = { ...customerDetail, archivedAt: '2026-12-26T09:00:00.000Z' };
    renderWithProviders(<CustomerDetail customerId={CUSTOMER_ID} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Ravi Patel' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/read-only/);
    for (const name of [/^Edit/, /^Archive$/, /Update KYC/, /Verify/, /Reject/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    // Reading stays possible, including the audited reveal.
    expect(screen.getByRole('button', { name: 'Show full PAN' })).toBeInTheDocument();
  });

  it('records KYC numbers: blank keeps a number, "remove" clears it', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CustomerDetail customerId={CUSTOMER_ID} />);
    await user.click(await screen.findByRole('button', { name: /Update KYC/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Update KYC details' });
    expect(within(dialog).getByText(/Only the last 4 digits are stored/)).toBeInTheDocument();
    await expectNoA11yViolations(dialog);

    const pan = within(dialog).getByRole('textbox', { name: 'PAN' });
    await user.type(pan, 'abcde1234');
    await user.click(within(dialog).getByRole('button', { name: 'Save KYC details' }));
    expect(
      await within(dialog).findByText(/PAN has 5 letters, 4 digits and 1 letter/),
    ).toBeInTheDocument();

    await user.type(pan, 'f');
    expect(pan).toHaveValue('ABCDE1234F');
    await user.click(within(dialog).getByRole('checkbox', { name: /Remove the recorded Aadhaar/ }));
    expect(within(dialog).getByRole('textbox', { name: 'Aadhaar number' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Save KYC details' }));
    await waitFor(() => {
      expect(calls(fetchMock).some((c) => c.method === 'PUT')).toBe(true);
    });
    const put = calls(fetchMock).find((c) => c.method === 'PUT');
    expect(put?.path).toBe(`${DETAIL_PATH}/kyc`);
    expect(put?.body).toEqual({ pan: 'ABCDE1234F', aadhaar: null, version: kyc.version });
  });

  it('reloads the latest details after a version conflict on edit', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((url, init) => {
      if (init?.method === 'PUT') {
        return apiError(409, 'VERSION_CONFLICT', 'Someone else changed this record.');
      }
      const path = new URL(url, 'http://buildora.test').pathname;
      if (path.endsWith('/duplicates')) return json({ data: [] });
      // The customer's bookings card.
      if (path.endsWith('/bookings')) {
        return json({ data: [], meta: { pageSize: 20, hasMore: false, nextCursor: null } });
      }
      return json({ data: detail });
    });
    renderWithProviders(<CustomerDetail customerId={CUSTOMER_ID} />);
    await user.click(await screen.findByRole('button', { name: /^Edit/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Ravi Patel' });
    const detailLoads = () =>
      calls(fetchMock).filter((c) => c.method === 'GET' && c.path === DETAIL_PATH).length;
    const before = detailLoads();

    await user.clear(within(dialog).getByRole('textbox', { name: 'Occupation' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Occupation' }), 'Architect');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /Someone else changed this customer/,
    );
    expect(detailLoads()).toBeGreaterThan(before);
    const put = calls(fetchMock).find((c) => c.method === 'PUT');
    expect(put?.body).toMatchObject({ occupation: 'Architect', version: customerDetail.version });
    // The user's change is kept for the next attempt.
    expect(within(dialog).getByRole('textbox', { name: 'Occupation' })).toHaveValue('Architect');
  });

  it('says "not found" for an unknown or malformed id', async () => {
    fetchMock.mockImplementation(() => apiError(404, 'NOT_FOUND', 'Customer not found.'));
    renderWithProviders(<CustomerDetail customerId={CUSTOMER_ID} />);
    expect(await screen.findByText('Customer not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to customers' })).toBeInTheDocument();
  });

  it('explains a refused request (403)', async () => {
    fetchMock.mockImplementation(() =>
      apiError(403, 'FORBIDDEN', 'You do not have permission to do this.'),
    );
    renderWithProviders(<CustomerDetail customerId={CUSTOMER_ID} />);
    expect(await screen.findByText('You cannot open this customer')).toBeInTheDocument();
  });
});

describe('kycPayload', () => {
  const blank = { pan: '', removePan: false, aadhaar: '', removeAadhaar: false };

  it('leaves out blank numbers (keep) and sends null for removed ones', () => {
    expect(kycPayload({ ...blank, pan: ' abcpe1234f ' }, kyc)).toEqual({
      pan: 'ABCPE1234F',
      version: kyc.version,
    });
    expect(kycPayload({ ...blank, removePan: true, aadhaar: '2345 6789-0123' }, kyc)).toEqual({
      pan: null,
      aadhaar: '234567890123',
      version: kyc.version,
    });
  });

  it('sends no version for a first recording and nothing when nothing changes', () => {
    expect(kycPayload({ ...blank, aadhaar: '234567890123' }, null)).toEqual({
      aadhaar: '234567890123',
    });
    expect(kycPayload(blank, kyc)).toBeNull();
  });
});
