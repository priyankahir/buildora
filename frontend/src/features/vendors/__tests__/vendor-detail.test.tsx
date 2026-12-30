import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionKey, VendorBankAccountDto, VendorDetailDto } from '@buildora/shared';
import { expectNoA11yViolations } from '@/test/a11y';
import {
  apiError,
  calls,
  json,
  renderWithProviders,
  workspaceWith,
  type FetchMock,
} from '@/features/customers/__tests__/fixtures';
import { ACCOUNT_REVEAL_SECONDS } from '../bank-accounts-card';
import { VendorDetail } from '../vendor-detail';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/o/sunrise-builders/vendors/${VENDOR_ID}`,
}));

const VENDOR_ID = '01900000-0000-7000-8000-0000000000v1';
const FULL_NUMBER = '501002345678';

const active: VendorBankAccountDto = {
  id: '01900000-0000-7000-8000-0000000000b1',
  accountHolderName: 'Shree Cement Traders',
  bankName: 'HDFC Bank',
  branch: 'Pune Camp',
  ifsc: 'HDFC0001234',
  accountMasked: 'XXXXXX5678',
  status: 'ACTIVE',
  requestedBy: { id: 'm2', name: 'Pavan Procurement' },
  requestedAt: '2026-12-20T05:00:00.000Z',
  decidedBy: { id: 'm3', name: 'Farid Finance' },
  decidedAt: '2026-12-21T05:00:00.000Z',
  rejectionReason: null,
  version: 2,
};

const pending: VendorBankAccountDto = {
  ...active,
  id: '01900000-0000-7000-8000-0000000000b2',
  bankName: 'State Bank of India',
  branch: null,
  ifsc: 'SBIN0000456',
  accountMasked: 'XXXXXX9012',
  status: 'PENDING',
  requestedBy: { id: 'm2', name: 'Pavan Procurement' },
  requestedAt: '2026-12-29T05:00:00.000Z',
  decidedBy: null,
  decidedAt: null,
  version: 1,
};

const vendor: VendorDetailDto = {
  id: VENDOR_ID,
  vendorCode: 'VEN-00001',
  name: 'Shree Cement Traders',
  legalName: null,
  isSupplier: true,
  isContractor: false,
  category: 'Cement & steel',
  gstin: '27ABCDE1234F1Z5',
  pan: null,
  contactName: 'Mahesh Patil',
  phone: '98200 11223',
  email: null,
  addressLine: null,
  city: 'Pune',
  state: 'Maharashtra',
  pincode: null,
  paymentTermsDays: 30,
  notes: null,
  activeBankAccount: { bankName: 'HDFC Bank', ifsc: 'HDFC0001234', accountMasked: 'XXXXXX5678' },
  bankChangePending: true,
  archivedAt: null,
  createdBy: { id: 'm2', name: 'Pavan Procurement' },
  version: 4,
  createdAt: '2026-12-20T04:00:00.000Z',
  bankAccounts: [pending, active],
};

/** A member with exactly these permissions and this member id. */
function member(memberId: string, permissions: PermissionKey[]) {
  const base = workspaceWith(permissions);
  return { ...base, context: { ...base.context, memberId } };
}

const PROCUREMENT = member('m2', ['vendor.view', 'vendor.manage', 'contractor.view']);
const FINANCE = member('m3', ['vendor.view', 'contractor.view', 'vendor.bank.approve']);
const READER = member('m4', ['vendor.view', 'contractor.view']);

describe('vendor detail', () => {
  const fetchMock: FetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    fetchMock.mockImplementation((url, init) => {
      const path = new URL(url, 'http://buildora.test').pathname;
      const method = init?.method ?? 'GET';
      if (path.endsWith('/reveal') && method === 'POST') {
        return json({ data: { accountNumber: FULL_NUMBER } });
      }
      if (path.endsWith('/decision') && method === 'POST') {
        return json({ data: { ...pending, status: 'ACTIVE', version: 2 } });
      }
      if (path.endsWith(`/vendors/${VENDOR_ID}`) && method === 'GET') return json({ data: vendor });
      return apiError(404, 'NOT_FOUND');
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const postCalls = () => calls(fetchMock).filter((c) => c.method === 'POST');

  it('shows details and masked bank accounts accessibly', async () => {
    const { container } = renderWithProviders(<VendorDetail vendorId={VENDOR_ID} />, {
      workspace: READER,
    });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Shree Cement Traders' }),
    ).toBeInTheDocument();
    expect(screen.getByText('VEN-00001')).toBeInTheDocument();
    expect(screen.getByText('Supplier')).toBeInTheDocument();
    expect(screen.getByText('30 days')).toBeInTheDocument();
    expect(screen.getByText('XXXXXX5678')).toBeInTheDocument();
    expect(screen.getByText('XXXXXX9012')).toBeInTheDocument();
    // Read-only member: no edit, no bank actions, no reveal.
    expect(screen.queryByRole('button', { name: /Edit/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show full number/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Waiting for someone allowed to approve/)).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('never offers the requester an approval of their own change', async () => {
    renderWithProviders(<VendorDetail vendorId={VENDOR_ID} />, {
      workspace: member('m2', [...PROCUREMENT.context.permissions, 'vendor.bank.approve']),
    });
    expect(
      await screen.findByText('You entered this account, so someone else must approve it.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Withdraw/ })).toBeInTheDocument();
    // A change is already waiting: no second one.
    expect(screen.queryByRole('button', { name: /Change account/ })).not.toBeInTheDocument();
  });

  it('lets another approver approve after confirming, with the loaded version', async () => {
    const user = userEvent.setup();
    renderWithProviders(<VendorDetail vendorId={VENDOR_ID} />, { workspace: FINANCE });
    await user.click(await screen.findByRole('button', { name: /Approve/ }));
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Approve this bank account?',
    });
    expect(within(confirm).getByText(/replaces the current account/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Approve account' }));
    await waitFor(() => {
      expect(postCalls()).toEqual([
        expect.objectContaining({
          path: `/vendors/${VENDOR_ID}/bank-accounts/${pending.id}/decision`,
          body: { decision: 'APPROVE', version: 1 },
        }),
      ]);
    });
    // Finance can approve but not edit the vendor itself.
    expect(screen.queryByRole('button', { name: /Edit/ })).not.toBeInTheDocument();
  });

  it('reveals a full account number only after confirmation, then hides it again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { queryClient } = renderWithProviders(<VendorDetail vendorId={VENDOR_ID} />, {
      workspace: FINANCE,
    });
    const [firstReveal] = await screen.findAllByRole('button', { name: 'Show full number' });
    await user.click(firstReveal!);
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Show the full account number?',
    });
    expect(postCalls()).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Show number' }));
    expect(await screen.findByText(FULL_NUMBER)).toBeInTheDocument();
    expect(postCalls()).toEqual([
      expect.objectContaining({ path: `/vendors/${VENDOR_ID}/bank-accounts/${active.id}/reveal` }),
    ]);
    await waitFor(() => {
      const cached = JSON.stringify([
        queryClient
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
        queryClient
          .getMutationCache()
          .getAll()
          .map((m) => m.state.data),
      ]);
      expect(cached).not.toContain(FULL_NUMBER);
    });
    act(() => {
      vi.advanceTimersByTime(ACCOUNT_REVEAL_SECONDS * 1000);
    });
    expect(screen.queryByText(FULL_NUMBER)).not.toBeInTheDocument();
    expect(screen.getByText('XXXXXX5678')).toBeInTheDocument();
  });

  it('checks the account number twice before sending it for approval', async () => {
    const user = userEvent.setup();
    const noPending: VendorDetailDto = {
      ...vendor,
      bankChangePending: false,
      bankAccounts: [active],
    };
    fetchMock.mockImplementation((url, init) => {
      const path = new URL(url, 'http://buildora.test').pathname;
      const method = init?.method ?? 'GET';
      if (path.endsWith('/bank-accounts') && method === 'POST') {
        return json({ data: { ...pending, accountMasked: 'XXXXXX3333' } }, 201);
      }
      if (path.endsWith(`/vendors/${VENDOR_ID}`)) return json({ data: noPending });
      return apiError(404, 'NOT_FOUND');
    });
    renderWithProviders(<VendorDetail vendorId={VENDOR_ID} />, { workspace: PROCUREMENT });
    await user.click(await screen.findByRole('button', { name: /Change account/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Change bank account' });
    await user.type(within(dialog).getByLabelText(/^Bank/), 'Axis Bank');
    await user.type(within(dialog).getByLabelText(/^IFSC/), 'UTIB0000123');
    await user.type(within(dialog).getByLabelText(/^Account number\b(?! again)/), '111122223333');
    await user.type(within(dialog).getByLabelText(/^Account number again/), '111122223334');
    await user.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    expect(
      await within(dialog).findByText('The two account numbers do not match'),
    ).toBeInTheDocument();
    expect(postCalls()).toHaveLength(0);

    const again = within(dialog).getByLabelText(/^Account number again/);
    await user.clear(again);
    await user.type(again, '1111 2222 3333');
    await user.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => {
      expect(postCalls()).toEqual([
        expect.objectContaining({
          path: `/vendors/${VENDOR_ID}/bank-accounts`,
          body: {
            accountHolderName: 'Shree Cement Traders',
            bankName: 'Axis Bank',
            branch: null,
            ifsc: 'UTIB0000123',
            accountNumber: '111122223333',
          },
        }),
      ]);
    });
  });
});
