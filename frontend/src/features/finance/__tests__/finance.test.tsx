import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionKey } from '@buildora/shared';
import { expectNoA11yViolations } from '@/test/a11y';
import { BookingAccountCard } from '../booking-account-card';
import { JournalFormDialog, journalTotals } from '../journal-form-dialog';
import { paiseToAmount, sumAmounts } from '../money';
import { PaymentDetail, paymentActions } from '../payment-detail';
import { RecordPaymentDialog } from '../record-payment-dialog';
import {
  BANK_ACCOUNT_ID,
  BOOKING_ID,
  CASH_ACCOUNT_ID,
  PAYMENT_ID,
  apiError,
  confirmedBooking,
  depositAccounts,
  draftJournal,
  json,
  openInvoice,
  payment,
  renderWithProviders,
  statement,
  workspaceWith,
  type FetchMock,
} from './fixtures';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/o/sunrise-builders/finance',
}));

const fetchMock: FetchMock = vi.fn();
const pathOf = (url: string) => new URL(url, 'http://buildora.test').pathname;
const headerOf = (init: RequestInit | undefined, name: string) =>
  (init?.headers as Record<string, string> | undefined)?.[name];
const postsTo = (suffix: string) =>
  fetchMock.mock.calls.filter(
    ([url, init]) => init?.method === 'POST' && pathOf(url).endsWith(suffix),
  );

let paymentResponses: (() => Promise<Response>)[] = [];

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  document.cookie = 'bld_csrf=t; path=/';
  fetchMock.mockReset();
  paymentResponses = [];
  fetchMock.mockImplementation((url, init) => {
    const path = pathOf(url);
    if (path.endsWith(`/finance/bookings/${BOOKING_ID}/statement`))
      return json({ data: statement });
    if (path.endsWith('/finance/deposit-accounts')) return json({ data: depositAccounts });
    if (path.endsWith('/finance/accounts')) return json({ data: depositAccounts });
    if (path.endsWith('/finance/payments') && init?.method === 'POST') {
      const next = paymentResponses.shift();
      return next ? next() : json({ data: payment }, 201);
    }
    if (path.endsWith(`/finance/payments/${PAYMENT_ID}`)) return json({ data: payment });
    if (path.endsWith('/finance/journals') && init?.method === 'POST') {
      return json({ data: draftJournal }, 201);
    }
    return apiError(404, 'NOT_FOUND');
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('money helpers', () => {
  it('adds amounts exactly in paise', () => {
    expect(sumAmounts(['0.10', '0.20'])).toBe('0.30');
    expect(sumAmounts(['1250000.55', '4,500.45'])).toBe('1254501.00');
    expect(paiseToAmount(5)).toBe('0.05');
    expect(
      journalTotals([
        { debit: '100.10', credit: '' },
        { debit: '', credit: '100.1' },
      ]),
    ).toEqual({
      debit: 10010,
      credit: 10010,
      balanced: true,
    });
    expect(journalTotals([{ debit: 'abc', credit: '' }]).balanced).toBe(false);
  });
});

describe('booking account card', { timeout: 15_000 }, () => {
  it('shows the money position with demands and payments', async () => {
    const { container } = renderWithProviders(<BookingAccountCard booking={confirmedBooking} />);
    const card = await screen.findByRole('region', { name: 'Account' });
    await within(card).findByText('DN-00001');
    const figure = (label: string) =>
      within(card).getByText(label).closest('div')?.querySelector('dd')?.textContent;
    expect(figure('Agreement value')).toBe('₹52,50,000.00');
    expect(figure('Demanded')).toBe('₹5,25,000.00');
    expect(figure('Received')).toBe('₹1,00,000.00');
    expect(figure('Outstanding')).toBe('₹4,25,000.00');
    expect(figure('Balance to collect')).toBe('₹51,50,000.00');
    expect(within(card).getByRole('link', { name: 'PAY-00001' })).toHaveAttribute(
      'href',
      `/o/sunrise-builders/finance/payments/${PAYMENT_ID}`,
    );
    expect(within(card).getByText(/RCT-00001/)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Raise demand' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Record payment' })).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('is hidden without finance permissions, and read-only without the action rights', async () => {
    const none = renderWithProviders(<BookingAccountCard booking={confirmedBooking} />, {
      workspace: workspaceWith(['booking.view']),
    });
    expect(none.container).toBeEmptyDOMElement();
    none.unmount();

    renderWithProviders(<BookingAccountCard booking={confirmedBooking} />, {
      workspace: workspaceWith(['booking.view', 'finance.invoice.view', 'finance.payment.view']),
    });
    const card = await screen.findByRole('region', { name: 'Account' });
    await within(card).findByText('DN-00001');
    expect(within(card).queryByRole('button', { name: 'Raise demand' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Record payment' })).toBeNull();
  });

  it('does not appear for a booking that is only on hold', () => {
    const { container } = renderWithProviders(
      <BookingAccountCard
        booking={{ ...confirmedBooking, status: 'ON_HOLD', confirmedAt: null }}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('record payment dialog', { timeout: 20_000 }, () => {
  const renderDialog = () =>
    renderWithProviders(
      <RecordPaymentDialog
        bookingId={BOOKING_ID}
        openDemands={[openInvoice]}
        open
        onClose={vi.fn()}
      />,
    );

  it('reuses the same Idempotency-Key when the submit is retried', async () => {
    const user = userEvent.setup();
    paymentResponses = [
      () => apiError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    ];
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'Record payment' });
    await waitFor(() => {
      expect(within(dialog).getByRole('combobox', { name: /Received into/ })).toHaveTextContent(
        /Bank account/,
      );
    });
    await user.type(within(dialog).getByRole('textbox', { name: /Amount/ }), '100000');
    await user.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    expect(
      await within(dialog).findByText('Something went wrong. Please try again.'),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    await waitFor(() => {
      expect(postsTo('/finance/payments')).toHaveLength(2);
    });
    const [first, second] = postsTo('/finance/payments');
    const key = headerOf(first?.[1], 'Idempotency-Key');
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(headerOf(second?.[1], 'Idempotency-Key')).toBe(key);
    const body = JSON.parse(String(second?.[1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      bookingId: BOOKING_ID,
      amount: '100000',
      mode: 'NEFT',
      cleared: true,
    });
    expect(body).not.toHaveProperty('allocations');
  });

  it('cheques cannot be recorded as cleared', async () => {
    const user = userEvent.setup();
    const { container } = renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'Record payment' });
    const cleared = within(dialog).getByRole('checkbox', { name: /Money already received/ });
    expect(cleared).toBeChecked();
    expect(cleared).toBeEnabled();
    await user.click(within(dialog).getByRole('combobox', { name: /Mode/ }));
    await user.click(await screen.findByRole('option', { name: 'Cheque' }));
    expect(cleared).not.toBeChecked();
    expect(cleared).toBeDisabled();
    expect(within(dialog).getByRole('textbox', { name: /Cheque number/ })).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('applies the amount to the chosen demands when not automatic', async () => {
    const user = userEvent.setup();
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: 'Record payment' });
    await waitFor(() => {
      expect(within(dialog).getByRole('combobox', { name: /Received into/ })).toHaveTextContent(
        /Bank account/,
      );
    });
    await user.type(within(dialog).getByRole('textbox', { name: /Amount/ }), '50000');
    await user.click(within(dialog).getByRole('checkbox', { name: /Automatically/ }));
    await user.type(within(dialog).getByRole('textbox', { name: /DN-00001/ }), '60000');
    await user.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    expect(
      await within(dialog).findByText('The amounts applied to demands are more than the payment.'),
    ).toBeInTheDocument();
    expect(postsTo('/finance/payments')).toHaveLength(0);

    await user.clear(within(dialog).getByRole('textbox', { name: /DN-00001/ }));
    await user.type(within(dialog).getByRole('textbox', { name: /DN-00001/ }), '50000');
    await user.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    await waitFor(() => {
      expect(postsTo('/finance/payments')).toHaveLength(1);
    });
    const body = JSON.parse(String(postsTo('/finance/payments')[0]?.[1]?.body)) as Record<
      string,
      unknown
    >;
    expect(body['allocations']).toEqual([{ invoiceId: openInvoice.id, amount: '50000.00' }]);
  });
});

describe('journal form', { timeout: 20_000 }, () => {
  it('refuses unbalanced lines and saves a balanced draft', async () => {
    const user = userEvent.setup();
    renderWithProviders(<JournalFormDialog entry={null} open onClose={vi.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'New journal entry' });
    await user.type(within(dialog).getByRole('textbox', { name: /Narration/ }), 'Owner capital');

    const accounts = within(dialog).getAllByRole('combobox', { name: /Account \(line/ });
    await user.click(accounts[0]!);
    await user.click(await screen.findByRole('option', { name: /1200 · Bank account/ }));
    await user.click(accounts[1]!);
    await user.click(await screen.findByRole('option', { name: /1100 · Cash in hand/ }));

    const debits = within(dialog).getAllByRole('textbox', { name: 'Debit' });
    const credits = within(dialog).getAllByRole('textbox', { name: 'Credit' });
    await user.type(debits[0]!, '1000');
    await user.type(credits[1]!, '900');
    expect(within(dialog).getByRole('status')).toHaveTextContent(/difference ₹100.00/);
    await user.click(within(dialog).getByRole('button', { name: 'Create draft' }));
    expect(await within(dialog).findByText('Debits and credits must be equal')).toBeInTheDocument();
    expect(postsTo('/finance/journals')).toHaveLength(0);

    await user.clear(credits[1]!);
    await user.type(credits[1]!, '1000');
    expect(within(dialog).getByRole('status')).toHaveTextContent(/balanced/);
    await user.click(within(dialog).getByRole('button', { name: 'Create draft' }));
    await waitFor(() => {
      expect(postsTo('/finance/journals')).toHaveLength(1);
    });
    const body = JSON.parse(String(postsTo('/finance/journals')[0]?.[1]?.body)) as {
      lines: { accountId: string; debit: string; credit: string }[];
    };
    expect(body.lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      [BANK_ACCOUNT_ID, '1000', '0'],
      [CASH_ACCOUNT_ID, '0', '1000'],
    ]);
  });
});

describe('payment actions', { timeout: 15_000 }, () => {
  it('offers only what fits the state and the member’s rights', () => {
    const all = { record: true, reverse: true };
    expect(paymentActions({ status: 'RECORDED' }, all).map((a) => a.kind)).toEqual([
      'clear',
      'bounce',
    ]);
    expect(paymentActions({ status: 'CLEARED' }, all).map((a) => a.kind)).toEqual([
      'bounce',
      'reverse',
    ]);
    expect(
      paymentActions({ status: 'CLEARED' }, { record: false, reverse: true }).map((a) => a.kind),
    ).toEqual(['reverse']);
    expect(paymentActions({ status: 'BOUNCED' }, all)).toEqual([]);
    expect(paymentActions({ status: 'RECORDED' }, { record: false, reverse: true })).toEqual([]);
  });

  it('payment page shows clear / bounce only to members who record payments', async () => {
    const withRights = renderWithProviders(<PaymentDetail paymentId={PAYMENT_ID} />);
    expect(await screen.findByRole('button', { name: 'Mark cleared' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark bounced' })).toBeInTheDocument();
    await expectNoA11yViolations(withRights.container);
    withRights.unmount();

    const viewer: PermissionKey[] = ['finance.payment.view'];
    renderWithProviders(<PaymentDetail paymentId={PAYMENT_ID} />, {
      workspace: workspaceWith(viewer),
    });
    expect(await screen.findByRole('heading', { name: 'Payment PAY-00001' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark cleared' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reverse payment' })).toBeNull();
  });
});
