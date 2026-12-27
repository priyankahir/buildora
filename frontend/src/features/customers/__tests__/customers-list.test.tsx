import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/a11y';
import { CustomersList } from '../customers-list';
import {
  OTHER_CUSTOMER_ID,
  apiError,
  calls,
  customerRow,
  duplicateMatch,
  json,
  renderWithProviders,
  workspaceWith,
  type FetchMock,
} from './fixtures';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/o/sunrise-builders/customers',
}));

const page = (data: unknown[], hasMore = false) =>
  json({ data, meta: { pageSize: 25, hasMore, nextCursor: hasMore ? 'next' : null } });

describe('customers list', () => {
  const fetchMock: FetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    router.push.mockReset();
    router.replace.mockReset();
    fetchMock.mockImplementation((url) => {
      const path = new URL(url, 'http://buildora.test').pathname;
      if (path.endsWith('/customers/duplicates')) return json({ data: [duplicateMatch] });
      if (path.endsWith('/organization/customers')) return page([customerRow]);
      return apiError(404, 'NOT_FOUND');
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const listCalls = () =>
    calls(fetchMock).filter((c) => c.method === 'GET' && c.path === '/customers');

  it('shows customers with their KYC status and opens one on row click', async () => {
    const user = userEvent.setup();
    const { container } = renderWithProviders(<CustomersList />);
    const link = await screen.findByRole('link', { name: 'Ravi Patel' });
    expect(link).toHaveAttribute('href', `/o/sunrise-builders/customers/${customerRow.id}`);
    const row = link.closest('tr');
    expect(row).not.toBeNull();
    expect(within(row!).getByText('CUS-00001')).toBeInTheDocument();
    expect(within(row!).getByText('Pending verification')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /new customer/i })).toBeInTheDocument();
    await expectNoA11yViolations(container);

    await user.click(within(row!).getByText('Ahmedabad'));
    expect(router.push).toHaveBeenCalledWith(`/o/sunrise-builders/customers/${customerRow.id}`);
  });

  it('sends search, KYC status and "include archived" filters to the API', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CustomersList />);
    await screen.findByRole('link', { name: 'Ravi Patel' });
    expect(listCalls()[0]?.params.get('includeArchived')).toBeNull();

    await user.click(screen.getByRole('button', { name: /KYC status/ }));
    await user.click(await screen.findByRole('option', { name: 'Verified' }));
    await waitFor(() => {
      expect(listCalls().at(-1)?.params.get('kycStatus')).toBe('VERIFIED');
    });
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('checkbox', { name: 'Include archived' }));
    await waitFor(() => {
      expect(listCalls().at(-1)?.params.get('includeArchived')).toBe('true');
    });

    await user.type(screen.getByRole('searchbox', { name: 'Search customers' }), 'ravi');
    await waitFor(() => {
      const last = listCalls().at(-1);
      expect(last?.params.get('q')).toBe('ravi');
      expect(last?.params.get('kycStatus')).toBe('VERIFIED');
      expect(last?.params.get('includeArchived')).toBe('true');
    });

    // Reset clears every filter.
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      const last = listCalls().at(-1);
      expect(last?.params.get('q')).toBeNull();
      expect(last?.params.get('kycStatus')).toBeNull();
      expect(last?.params.get('includeArchived')).toBeNull();
    });
  });

  it('offers a create button in the empty state when allowed', async () => {
    fetchMock.mockImplementation(() => page([]));
    renderWithProviders(<CustomersList />);
    expect(await screen.findByText('No customers yet')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /new customer/i })).toHaveLength(2);
  });

  it('hides creation for members without customer.create', async () => {
    fetchMock.mockImplementation(() => page([]));
    renderWithProviders(<CustomersList />, { workspace: workspaceWith(['customer.view']) });
    expect(await screen.findByText('No customers yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /new customer/i })).not.toBeInTheDocument();
  });

  it('does not call the API without customer.view', () => {
    renderWithProviders(<CustomersList />, { workspace: workspaceWith(['crm.lead.view_own']) });
    expect(screen.getByText('No access to customers')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the API error with a retry', async () => {
    fetchMock.mockImplementation(() => apiError(500, 'INTERNAL_ERROR', 'Database unavailable'));
    renderWithProviders(<CustomersList />);
    expect(await screen.findByText('Database unavailable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('warns about a possible duplicate while creating, without blocking', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CustomersList />);
    await screen.findByRole('link', { name: 'Ravi Patel' });
    await user.click(screen.getByRole('button', { name: /new customer/i }));
    const dialog = await screen.findByRole('dialog', { name: 'New customer' });

    await user.type(within(dialog).getByRole('textbox', { name: /^Phone/ }), '98123 45678');
    const warning = await within(dialog).findByText(
      'A customer with this phone number or email already exists.',
      undefined,
      { timeout: 2000 },
    );
    const match = within(dialog).getByRole('link', { name: /CUS-00007 Ravi Kumar Patel/ });
    expect(match).toHaveAttribute('href', `/o/sunrise-builders/customers/${OTHER_CUSTOMER_ID}`);
    expect(match).toHaveAttribute('target', '_blank');
    expect(warning.closest('[role="status"]')).not.toBeNull();
    const check = calls(fetchMock).find((c) => c.path === '/customers/duplicates');
    expect(check?.params.get('phone')).toBe('98123 45678');
    // Non-blocking: saving stays possible.
    expect(within(dialog).getByRole('button', { name: 'Create customer' })).toBeEnabled();
  });

  it('creates a customer and opens it', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((url, init) => {
      const path = new URL(url, 'http://buildora.test').pathname;
      if (path.endsWith('/customers/duplicates')) return json({ data: [] });
      if (init?.method === 'POST') {
        return json(
          { data: { ...customerRow, id: OTHER_CUSTOMER_ID, customerCode: 'CUS-00008' } },
          201,
        );
      }
      return page([customerRow]);
    });
    renderWithProviders(<CustomersList />);
    await screen.findByRole('link', { name: 'Ravi Patel' });
    await user.click(screen.getByRole('button', { name: /new customer/i }));
    const dialog = await screen.findByRole('dialog', { name: 'New customer' });

    // Required fields are checked before anything is sent.
    await user.click(within(dialog).getByRole('button', { name: 'Create customer' }));
    expect(await within(dialog).findByText('Phone number is required')).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: /Full name/ })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(calls(fetchMock).some((c) => c.method === 'POST')).toBe(false);

    await user.type(within(dialog).getByRole('textbox', { name: /Full name/ }), 'Meera Joshi');
    await user.type(within(dialog).getByRole('textbox', { name: /^Phone/ }), '9898989898');
    await user.click(within(dialog).getByRole('button', { name: 'Create customer' }));
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(
        `/o/sunrise-builders/customers/${OTHER_CUSTOMER_ID}`,
      );
    });
    const post = calls(fetchMock).find((c) => c.method === 'POST');
    expect(post?.body).toMatchObject({ fullName: 'Meera Joshi', phone: '9898989898', email: null });
  });
});
