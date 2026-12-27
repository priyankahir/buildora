import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/a11y';
import { BookingDetail } from '../booking-detail';
import { BookingsList, holdTimeLeft } from '../bookings-list';
import {
  BOOKING_ID,
  apiError,
  booking,
  calls,
  confirmedBooking,
  json,
  page,
  plan,
  quote,
  renderWithProviders,
  summary,
  workspaceWith,
  type FetchMock,
} from './fixtures';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/o/sunrise-builders/bookings',
}));

const fetchMock: FetchMock = vi.fn();
let current = booking;
let approvalReasons: string[] = [];

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  document.cookie = 'bld_csrf=t; path=/';
  fetchMock.mockReset();
  router.push.mockReset();
  current = booking;
  approvalReasons = [];
  fetchMock.mockImplementation((url, init) => {
    const path = new URL(url, 'http://buildora.test').pathname;
    if (path.endsWith('/organization/bookings')) return json(page([summary]));
    if (path.endsWith(`/bookings/${BOOKING_ID}/quote`))
      return json({ data: quote(approvalReasons) });
    if (path.endsWith(`/bookings/${BOOKING_ID}/confirm`) && init?.method === 'POST') {
      return json({
        data: { ...current, status: approvalReasons.length ? 'PENDING_APPROVAL' : 'CONFIRMED' },
      });
    }
    if (path.endsWith(`/bookings/${BOOKING_ID}`)) return json({ data: current });
    if (path.endsWith('/organization/payment-plans')) return json({ data: [plan] });
    if (path.endsWith('/organization/projects')) return json(page([]));
    return apiError(404, 'NOT_FOUND');
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('holdTimeLeft', () => {
  it('counts down in minutes, hours and days', () => {
    const now = Date.parse('2027-01-01T00:00:00Z');
    expect(holdTimeLeft('2027-01-01T00:10:00Z', now)).toBe('10 min left');
    expect(holdTimeLeft('2027-01-01T05:30:00Z', now)).toBe('5 h 30 min left');
    expect(holdTimeLeft('2027-01-05T00:00:00Z', now)).toBe('4 days left');
    expect(holdTimeLeft('2026-12-31T23:00:00Z', now)).toBe('Ran out');
  });
});

describe('bookings list', { timeout: 15_000 }, () => {
  it('lists bookings with status, unit and customer; links open the booking', async () => {
    const { container } = renderWithProviders(<BookingsList />);
    const link = await screen.findByRole('link', { name: 'BKG-00001' });
    expect(link).toHaveAttribute('href', `/o/sunrise-builders/bookings/${BOOKING_ID}`);
    const row = link.closest('tr');
    expect(within(row!).getByText('A-1203')).toBeInTheDocument();
    expect(within(row!).getByText('Ravi Patel')).toBeInTheDocument();
    expect(within(row!).getByText('On hold')).toBeInTheDocument();
    expect(within(row!).getByText(/left$/)).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('filters by status on the server', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BookingsList />);
    await screen.findByRole('link', { name: 'BKG-00001' });
    await user.click(screen.getByRole('button', { name: /^Status/ }));
    await user.click(await screen.findByRole('option', { name: 'Confirmed' }));
    await waitFor(() => {
      const last = calls(fetchMock)
        .filter((c) => c.path === '/bookings')
        .at(-1);
      expect(last?.params.get('status')).toBe('CONFIRMED');
    });
  });

  it('explains when the member may not view bookings', () => {
    renderWithProviders(<BookingsList />, { workspace: workspaceWith(['customer.view']) });
    expect(screen.getByText('No access to bookings')).toBeInTheDocument();
    expect(calls(fetchMock).some((c) => c.path === '/bookings')).toBe(false);
  });
});

describe('booking detail', { timeout: 20_000 }, () => {
  it('a hold offers Confirm and Release to someone who may do both', async () => {
    const { container } = renderWithProviders(<BookingDetail bookingId={BOOKING_ID} />);
    expect(await screen.findByRole('heading', { name: 'Booking BKG-00001' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Release hold' })).toBeInTheDocument();
    expect(screen.getByText(/On hold until/)).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('shows no actions to a member who may only view bookings', async () => {
    renderWithProviders(<BookingDetail bookingId={BOOKING_ID} />, {
      workspace: workspaceWith(['booking.view']),
    });
    await screen.findByRole('heading', { name: 'Booking BKG-00001' });
    expect(screen.queryByRole('button', { name: 'Confirm booking' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Release hold' })).toBeNull();
  });

  it('a confirmed booking shows its price, schedule and the next steps', async () => {
    current = confirmedBooking;
    renderWithProviders(<BookingDetail bookingId={BOOKING_ID} />);
    await screen.findByRole('heading', { name: 'Booking BKG-00001' });
    expect(screen.getByRole('button', { name: 'Record agreement' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Transfer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Release hold' })).toBeNull();
    const schedule = screen.getByRole('table', { name: 'Instalments' });
    expect(within(schedule).getByText('On possession')).toBeInTheDocument();
    expect(within(schedule).getByText('On reaching a stage')).toBeInTheDocument();
  });

  it('a pending approval offers Approve and Reject only to approvers', async () => {
    current = { ...confirmedBooking, status: 'PENDING_APPROVAL', confirmedAt: null };
    const { unmount } = renderWithProviders(<BookingDetail bookingId={BOOKING_ID} />);
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
    unmount();
    renderWithProviders(<BookingDetail bookingId={BOOKING_ID} />, {
      workspace: workspaceWith(['booking.view', 'booking.confirm']),
    });
    await screen.findByRole('heading', { name: 'Booking BKG-00001' });
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('an unknown booking shows "not found"', async () => {
    fetchMock.mockImplementation(() => apiError(404, 'NOT_FOUND'));
    renderWithProviders(<BookingDetail bookingId={BOOKING_ID} />);
    expect(await screen.findByText('Booking not found')).toBeInTheDocument();
  });
});

describe('confirm dialog', { timeout: 20_000 }, () => {
  it('previews the price live and confirms with the chosen plan', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BookingDetail bookingId={BOOKING_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Confirm booking' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm BKG-00001' });
    expect(await within(dialog).findByTestId('quote-agreement-value')).toHaveTextContent(
      '52,50,000',
    );

    await user.click(within(dialog).getByRole('combobox', { name: /Payment plan/ }));
    await user.click(await screen.findByRole('option', { name: /Construction linked/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Confirm booking' }));
    await waitFor(() => {
      const post = calls(fetchMock).find((c) => c.path.endsWith('/confirm'));
      expect(post?.body).toMatchObject({ paymentPlanId: plan.id, discountAmount: '0', version: 1 });
    });
    await expectNoA11yViolations(document.body);
  });

  it('says when the booking will wait for approval', async () => {
    approvalReasons = ['A discount needs approval.'];
    const user = userEvent.setup();
    renderWithProviders(<BookingDetail bookingId={BOOKING_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Confirm booking' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm BKG-00001' });
    expect(await within(dialog).findByText('A discount needs approval.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Send for approval' })).toBeInTheDocument();
  });

  it('asks for a reason when a discount is given', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BookingDetail bookingId={BOOKING_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Confirm booking' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm BKG-00001' });
    await user.click(within(dialog).getByRole('combobox', { name: /Payment plan/ }));
    await user.click(await screen.findByRole('option', { name: /Construction linked/ }));
    const discount = within(dialog).getByRole('textbox', { name: /Discount on base price/ });
    await user.clear(discount);
    await user.type(discount, '50000');
    await user.click(
      within(dialog).getByRole('button', { name: /Confirm booking|Send for approval/ }),
    );
    expect(await within(dialog).findByText('Give a reason for the discount')).toBeInTheDocument();
    expect(calls(fetchMock).some((c) => c.path.endsWith('/confirm'))).toBe(false);
  });
});
