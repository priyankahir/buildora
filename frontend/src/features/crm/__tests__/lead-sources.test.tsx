import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/a11y';
import { LeadSourcesSettings } from '../lead-sources-settings';
import { json, sources, wrap } from './crm-fixtures';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/o/sunrise-builders/settings/lead-sources',
}));

// Screens + axe are slow when CI runs many test files in parallel.
describe('LeadSourcesSettings', { timeout: 15_000 }, () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    fetchMock.mockImplementation((url, init) => {
      if (url.includes('/crm/lead-sources') && init?.method === 'POST') {
        return json(
          {
            error: {
              code: 'CONFLICT',
              message: 'A lead source with this name already exists.',
              details: [{ field: 'name', message: 'Already used' }],
            },
          },
          409,
        );
      }
      if (url.includes('/crm/lead-sources/') && init?.method === 'PUT') {
        return json({ data: { ...sources[0], ...JSON.parse(String(init.body)) } });
      }
      if (url.includes('/crm/lead-sources')) return json({ data: sources });
      return json({ error: { code: 'NOT_FOUND', message: 'x' } }, 404);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists sources in order with their state', async () => {
    const { container } = render(wrap(<LeadSourcesSettings />));
    const items = await screen.findAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining('Walk-in'),
      expect.stringContaining('Website'),
      expect.stringContaining('Newspaper'),
    ]);
    expect(items[2]).toHaveTextContent('Inactive');
    expect(screen.getByRole('button', { name: 'Move Walk-in up' })).toBeDisabled();
    await expectNoA11yViolations(container);
  });

  it('moves a source down by swapping positions', async () => {
    const user = userEvent.setup();
    render(wrap(<LeadSourcesSettings />));
    await user.click(await screen.findByRole('button', { name: 'Move Walk-in down' }));
    await waitFor(() => {
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(2);
    });
    const puts = fetchMock.mock.calls
      .filter(([, init]) => init?.method === 'PUT')
      .map(([url, init]) => ({ url, body: JSON.parse(String(init?.body)) as unknown }));
    expect(puts).toEqual([
      {
        url: expect.stringContaining(`/lead-sources/${sources[1]!.id}`),
        body: { name: 'Website', isActive: true, sortOrder: 1 },
      },
      {
        url: expect.stringContaining(`/lead-sources/${sources[0]!.id}`),
        body: { name: 'Walk-in', isActive: true, sortOrder: 2 },
      },
    ]);
  });

  it('shows a duplicate name on the field', async () => {
    const user = userEvent.setup();
    render(wrap(<LeadSourcesSettings />));
    await user.click(await screen.findByRole('button', { name: 'Add source' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a lead source' });
    await user.type(within(dialog).getByRole('textbox', { name: /Name/ }), 'walk-in');
    await user.click(within(dialog).getByRole('button', { name: 'Add source' }));
    expect(await within(dialog).findByText('Already used')).toBeInTheDocument();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/already exists/);
  });

  it('is read-only without the CRM settings permission', async () => {
    render(wrap(<LeadSourcesSettings />, 'SALES_EXECUTIVE'));
    await screen.findAllByRole('listitem');
    expect(screen.queryByRole('button', { name: 'Add source' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Move / })).toBeNull();
    expect(screen.getByText(/can see the lead sources but not change them/)).toBeInTheDocument();
  });
});
