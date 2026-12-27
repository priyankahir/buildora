import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DuplicateMatchesDto } from '@buildora/shared';
import { expectNoA11yViolations } from '@/test/a11y';
import { LeadFormDialog } from '../lead-form-dialog';
import {
  NEHA,
  calledUrls,
  json,
  lastBody,
  lead,
  page,
  project,
  sources,
  wrap,
} from './crm-fixtures';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/o/sunrise-builders/crm',
}));

const matches: DuplicateMatchesDto = {
  leads: [
    {
      id: '01900000-0000-7000-8000-0000000000d1',
      fullName: 'Ravi P.',
      status: 'QUALIFIED',
      assignedTo: NEHA,
      matchedOn: ['phone'],
    },
  ],
  hiddenLeadCount: 1,
  customers: [
    {
      id: '01900000-0000-7000-8000-0000000000e1',
      customerCode: 'CUS-00012',
      fullName: 'Ravi Patel',
      matchedOn: ['phone'],
    },
  ],
};

// Dialogs + axe are slow when CI runs many test files in parallel.
describe('LeadFormDialog', { timeout: 15_000 }, () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    fetchMock.mockImplementation((url, init) => {
      if (url.includes('/crm/duplicates')) return json({ data: matches });
      if (url.includes('/crm/lead-sources')) return json({ data: sources });
      if (url.includes('/crm/assignable-members')) return json({ data: [NEHA] });
      if (url.includes('/organization/projects')) return json(page([project]));
      if (url.includes('/crm/leads') && init?.method === 'POST') {
        return json({ data: { ...lead, id: '01900000-0000-7000-8000-0000000000f1' } }, 201);
      }
      return json({ error: { code: 'NOT_FOUND', message: 'x' } }, 404);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('warns about possible duplicates while typing, linking leads you may open and counting the rest', async () => {
    const user = userEvent.setup();
    render(wrap(<LeadFormDialog open lead={null} onClose={vi.fn()} />));
    const dialog = await screen.findByRole('dialog', { name: 'New lead' });

    // Numbers are often pasted from WhatsApp or a call log.
    await user.click(within(dialog).getByRole('textbox', { name: /Phone/ }));
    await user.paste('98123 45678');

    const openable = await within(dialog).findByRole('link', { name: /Ravi P\./ });
    expect(openable).toHaveAttribute(
      'href',
      '/o/sunrise-builders/crm/leads/01900000-0000-7000-8000-0000000000d1',
    );
    // Leads the member may not open are only counted (the API sends no details).
    expect(
      within(dialog).getByText(/1 lead you cannot open has the same details/),
    ).toBeInTheDocument();
    // Existing customers are listed too.
    expect(within(dialog).getByRole('link', { name: /CUS-00012/ })).toHaveAttribute(
      'href',
      '/o/sunrise-builders/customers/01900000-0000-7000-8000-0000000000e1',
    );
    // Asked once typing paused, with the number as typed (the API normalises it).
    expect(calledUrls(fetchMock, '/crm/duplicates').at(-1)).toContain('phone=98123 45678');
    // Never blocks saving.
    expect(within(dialog).getByRole('button', { name: 'Create lead' })).toBeEnabled();
    await expectNoA11yViolations(document.body);
  });

  it('does not look up incomplete phone numbers', async () => {
    const user = userEvent.setup();
    render(wrap(<LeadFormDialog open lead={null} onClose={vi.fn()} />));
    const dialog = await screen.findByRole('dialog', { name: 'New lead' });
    await user.type(within(dialog).getByRole('textbox', { name: /Phone/ }), '98123');
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(calledUrls(fetchMock, '/crm/duplicates')).toEqual([]);
    expect(within(dialog).queryByText(/may already be in Buildora/)).toBeNull();
  });

  it('creates a lead with the cleaned values (duplicates do not block it)', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    const onClose = vi.fn();
    render(wrap(<LeadFormDialog open lead={null} onClose={onClose} onCreated={onCreated} />));
    const dialog = await screen.findByRole('dialog', { name: 'New lead' });
    await user.type(within(dialog).getByRole('textbox', { name: /Full name/ }), '  Ravi Patel ');
    await user.click(within(dialog).getByRole('textbox', { name: /Phone/ }));
    await user.paste('98123 45678');
    await user.type(within(dialog).getByRole('textbox', { name: /Budget up to/ }), '55,00,000');
    expect(within(dialog).getByText('= ₹55,00,000.00')).toBeInTheDocument();
    await within(dialog).findByText(/may already be in Buildora/);
    await user.click(within(dialog).getByRole('button', { name: 'Create lead' }));

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalled();
    });
    expect(onClose).toHaveBeenCalled();
    expect(lastBody(fetchMock, '/crm/leads', 'POST')).toMatchObject({
      fullName: 'Ravi Patel',
      phone: '98123 45678',
      budgetMax: '5500000',
      budgetMin: null,
      projectId: null,
      assignedMemberId: null,
    });
  });
});
