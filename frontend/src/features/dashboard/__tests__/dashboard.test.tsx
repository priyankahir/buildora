import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardSummaryDto } from '@buildora/shared';
import {
  OWNER,
  apiError,
  json,
  renderWithProviders,
  type FetchMock,
} from '@/features/customers/__tests__/fixtures';
import { SampleBanner } from '@/features/organizations/sample-organization';
import { expectNoA11yViolations } from '@/test/a11y';
import { monthLabel } from '../dashboard-charts';
import { DashboardOverview } from '../dashboard-overview';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace }),
  usePathname: () => '/o/sunrise-builders/dashboard',
}));

const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];

const full: DashboardSummaryDto = {
  generatedAt: '2026-12-30T06:00:00.000Z',
  timeZone: 'Asia/Kolkata',
  month: '2026-12',
  projects: { active: 2 },
  units: {
    total: 80,
    available: 70,
    onHold: 2,
    booked: 6,
    sold: 1,
    unavailable: 1,
    byProject: [
      {
        projectId: 'p1',
        code: 'SKY',
        name: 'Skyline Residency',
        available: 35,
        onHold: 2,
        booked: 2,
        sold: 1,
        unavailable: 0,
      },
    ],
  },
  sales: {
    bookingsThisMonth: 3,
    bookingValueThisMonth: '13500000.00',
    monthly: months.map((month, i) => ({ month, bookings: i, value: `${String(i * 4500000)}.00` })),
    holdsExpiringSoon: [
      {
        bookingId: 'b1',
        bookingNumber: 'BKG-00009',
        unitLabel: 'Tower A A-101',
        customerName: 'Asha Buyer',
        holdExpiresAt: '2026-12-30T12:00:00.000Z',
      },
    ],
  },
  collections: {
    thisMonth: '100000.00',
    monthly: months.map((month) => ({ month, amount: '100000.00' })),
  },
  receivables: {
    outstanding: '350000.00',
    overdue: '350000.00',
    overdueCount: 1,
    overdueDemands: [
      {
        invoiceId: 'i1',
        invoiceNumber: 'DN-00001',
        customerName: 'Ravi Patel',
        bookingNumber: 'BKG-00001',
        dueDate: '2026-01-15',
        outstanding: '350000.00',
      },
    ],
  },
  crm: {
    openLeads: 12,
    newThisMonth: 4,
    myFollowUps: [
      {
        followUpId: 'f1',
        leadId: 'l1',
        leadName: 'Dashboard Lead',
        dueAt: '2026-12-29T05:00:00.000Z',
        note: 'Share floor plans',
        overdue: true,
      },
    ],
  },
};

const fetchMock: FetchMock = vi.fn();
let summary: () => Promise<Response> = () => json({ data: full });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  document.cookie = 'bld_csrf=t; path=/';
  fetchMock.mockReset();
  replace.mockReset();
  summary = () => json({ data: full });
  fetchMock.mockImplementation((url, init) => {
    const path = new URL(url, 'http://buildora.test').pathname;
    if (path.endsWith('/organization/dashboard')) return summary();
    if (path.endsWith('/organization/sample/close') && init?.method === 'POST')
      return Promise.resolve(new Response(null, { status: 204 }));
    return apiError(404, 'NOT_FOUND');
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('dashboard', () => {
  it('shows the headline figures, the charts’ tables and the attention lists', async () => {
    const { container } = renderWithProviders(<DashboardOverview />);
    expect(await screen.findByText('Units available')).toBeInTheDocument();
    expect(screen.getByText('70')).toBeInTheDocument();
    expect(screen.getByText('of 80 · 2 on hold')).toBeInTheDocument();
    expect(screen.getByText('Bookings this month')).toBeInTheDocument();
    expect(screen.getByText('Sales and collections')).toBeInTheDocument();
    expect(screen.getByText('Unit availability')).toBeInTheDocument();
    // Table views carry the exact amounts.
    expect(screen.getByText('December 2026')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Skyline Residency' })).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Ravi Patel/ })).toHaveAttribute(
      'href',
      '/o/sunrise-builders/finance/invoices/i1',
    );
    expect(screen.getByRole('link', { name: /Dashboard Lead/ })).toHaveAttribute(
      'href',
      '/o/sunrise-builders/crm/leads/l1',
    );
    expect(screen.getByText(/Overdue ·/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Asha Buyer/ })).toHaveAttribute(
      'href',
      '/o/sunrise-builders/bookings/b1',
    );
    await expectNoA11yViolations(container);
  });

  it('leaves out the areas the member may not see', async () => {
    summary = () => json({ data: { ...full, collections: null, receivables: null, crm: null } });
    renderWithProviders(<DashboardOverview />);
    expect(await screen.findByText('Sales')).toBeInTheDocument();
    expect(screen.queryByText('Collected this month')).not.toBeInTheDocument();
    expect(screen.queryByText('Overdue demands')).not.toBeInTheDocument();
    expect(screen.queryByText('My follow-ups')).not.toBeInTheDocument();
  });

  it('explains when the role shows nothing', async () => {
    summary = () =>
      json({
        data: {
          ...full,
          projects: null,
          units: null,
          sales: null,
          collections: null,
          receivables: null,
          crm: null,
        },
      });
    renderWithProviders(<DashboardOverview />);
    expect(await screen.findByText('Nothing to show for your role yet')).toBeInTheDocument();
  });

  it('points a new organization to its first project', async () => {
    summary = () =>
      json({
        data: {
          ...full,
          projects: { active: 0 },
          units: { ...full.units, total: 0, byProject: [] } as DashboardSummaryDto['units'],
        },
      });
    renderWithProviders(<DashboardOverview />);
    expect(await screen.findByText('Add your first project')).toBeInTheDocument();
  });

  it('shows an error with a retry', async () => {
    summary = () => apiError(500, 'INTERNAL_ERROR');
    renderWithProviders(<DashboardOverview />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('labels months without shifting them across time zones', () => {
    expect(monthLabel('2026-01')).toBe('Jan 26');
    expect(monthLabel('2026-12', 'long')).toBe('December 2026');
  });
});

describe('sample banner', () => {
  const sampleWorkspace = {
    ...OWNER,
    context: {
      ...OWNER.context,
      organization: { ...OWNER.context.organization, isSample: true },
    },
  };

  it('is not shown in a real organization', () => {
    renderWithProviders(<SampleBanner />);
    expect(screen.queryByText('Sample data.')).not.toBeInTheDocument();
  });

  it('marks a sample workspace and closes it after confirmation', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SampleBanner />, { workspace: sampleWorkspace });
    expect(screen.getByText('Sample data.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close sample' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Close sample' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/select-organization'));
    const closeCalls = fetchMock.mock.calls.filter(([url]) =>
      url.includes('/organization/sample/close'),
    );
    expect(closeCalls).toHaveLength(1);
  });
});
