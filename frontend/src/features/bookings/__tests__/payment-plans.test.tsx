import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/a11y';
import { PaymentPlansSettings, totalText } from '../payment-plans-settings';
import { apiError, calls, json, page, plan, renderWithProviders, type FetchMock } from './fixtures';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/o/sunrise-builders/settings/payment-plans',
}));

describe('payment plans', { timeout: 20_000 }, () => {
  const fetchMock: FetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    fetchMock.mockImplementation((url, init) => {
      const path = new URL(url, 'http://buildora.test').pathname;
      if (path.endsWith('/organization/payment-plans') && init?.method === 'POST') {
        return json({ data: plan }, 201);
      }
      if (path.endsWith('/organization/payment-plans')) return json({ data: [plan] });
      if (path.endsWith('/organization/projects')) return json(page([]));
      return apiError(404, 'NOT_FOUND');
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('formats the running total', () => {
    expect(totalText(1_000_000)).toBe('100%');
    expect(totalText(900_000)).toBe('90% — 10% to go');
    expect(totalText(1_025_000)).toBe('102.5% — 2.5% too much');
  });

  it('lists plans with their instalments', async () => {
    const { container } = renderWithProviders(<PaymentPlansSettings />);
    expect(await screen.findByRole('heading', { name: 'Construction linked' })).toBeInTheDocument();
    expect(screen.getByText(/All projects · used by 2 bookings/)).toBeInTheDocument();
    expect(screen.getByText('90%')).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('will not save a plan whose instalments do not add up to 100%', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PaymentPlansSettings />);
    await screen.findByRole('heading', { name: 'Construction linked' });
    await user.click(screen.getAllByRole('button', { name: 'New plan' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'New payment plan' });
    expect(within(dialog).getByRole('status')).toHaveTextContent('Total 100%');

    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Quick plan');
    const shares = within(dialog).getAllByRole('textbox', { name: /Share %/ });
    await user.clear(shares[2]!);
    await user.type(shares[2]!, '60');
    expect(within(dialog).getByRole('status')).toHaveTextContent('90% — 10% to go');

    await user.click(within(dialog).getByRole('button', { name: 'Create plan' }));
    expect(
      await within(dialog).findByText('The instalments must add up to exactly 100%'),
    ).toBeInTheDocument();
    expect(calls(fetchMock).some((c) => c.method === 'POST')).toBe(false);

    await user.clear(shares[2]!);
    await user.type(shares[2]!, '70');
    await user.click(within(dialog).getByRole('button', { name: 'Create plan' }));
    await waitFor(() => {
      const post = calls(fetchMock).find((c) => c.method === 'POST');
      expect(post?.body).toMatchObject({ name: 'Quick plan', projectId: null });
    });
  });
});
