import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/a11y';
import { ChangeStatusDialog } from '../lead-dialogs';
import { json, lastBody, lead, wrap } from './crm-fixtures';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/o/sunrise-builders/crm',
}));

// Dialogs + axe are slow when CI runs many test files in parallel.
describe('ChangeStatusDialog', { timeout: 15_000 }, () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    fetchMock.mockImplementation((url, init) => {
      if (url.includes('/status') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { status: string; lostReason?: string };
        return json({ data: { ...lead, ...body, version: lead.version + 1 } });
      }
      return json({ error: { code: 'NOT_FOUND', message: 'x' } }, 404);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('offers every manual status but never “Won”', async () => {
    render(wrap(<ChangeStatusDialog lead={lead} open onClose={vi.fn()} />));
    const dialog = await screen.findByRole('dialog', { name: 'Change status' });
    const radios = within(dialog).getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('value'))).toEqual([
      'NEW',
      'CONTACTED',
      'QUALIFIED',
      'SITE_VISIT_SCHEDULED',
      'SITE_VISIT_DONE',
      'NEGOTIATION',
      'LOST',
    ]);
    expect(within(dialog).getByRole('radio', { name: /Contacted/ })).toBeChecked();
    await expectNoA11yViolations(document.body);
  });

  it('requires a reason before marking a lead lost, then sends it', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(wrap(<ChangeStatusDialog lead={lead} open onClose={onClose} />));
    const dialog = await screen.findByRole('dialog', { name: 'Change status' });

    await user.click(within(dialog).getByRole('radio', { name: 'Lost' }));
    const reason = within(dialog).getByRole('textbox', { name: /Why was it lost/ });
    await user.click(within(dialog).getByRole('button', { name: 'Change status' }));

    expect(await within(dialog).findByText('Say why the lead was lost')).toBeInTheDocument();
    expect(reason).toHaveAttribute('aria-invalid', 'true');
    expect(fetchMock).not.toHaveBeenCalled();

    // A common reason fills the field in one click; it stays editable.
    await user.click(within(dialog).getByRole('button', { name: 'Bought elsewhere' }));
    expect(reason).toHaveValue('Bought elsewhere');
    await user.type(reason, ' (Godrej project)');
    await user.click(within(dialog).getByRole('button', { name: 'Change status' }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(lastBody(fetchMock, `/crm/leads/${lead.id}/status`, 'POST')).toEqual({
      status: 'LOST',
      lostReason: 'Bought elsewhere (Godrej project)',
      version: 3,
    });
  });

  it('does not send a lost reason for other statuses', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(wrap(<ChangeStatusDialog lead={lead} open onClose={onClose} />));
    const dialog = await screen.findByRole('dialog', { name: 'Change status' });
    await user.click(within(dialog).getByRole('radio', { name: 'Qualified' }));
    expect(within(dialog).queryByRole('textbox', { name: /Why was it lost/ })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Change status' }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(lastBody(fetchMock, '/status', 'POST')).toEqual({ status: 'QUALIFIED', version: 3 });
  });

  it('shows a clear message when someone else changed the lead first', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(() =>
      json({ error: { code: 'VERSION_CONFLICT', message: 'Version conflict' } }, 409),
    );
    render(wrap(<ChangeStatusDialog lead={lead} open onClose={vi.fn()} />));
    const dialog = await screen.findByRole('dialog', { name: 'Change status' });
    await user.click(within(dialog).getByRole('radio', { name: 'Negotiation' }));
    await user.click(within(dialog).getByRole('button', { name: 'Change status' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Someone else changed this/);
  });
});
