import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/a11y';
import { CrmHome } from '../crm-home';
import {
  NEHA,
  calledUrls,
  followUp,
  json,
  lead,
  page,
  project,
  sources,
  summary,
  wrap,
} from './crm-fixtures';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/o/sunrise-builders/crm',
}));

// Whole screens + axe are slow when CI runs many test files in parallel.
describe('CrmHome', { timeout: 15_000 }, () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  const leadsUrls = () => calledUrls(fetchMock, '/crm/leads?');
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    router.push.mockClear();
    router.replace.mockClear();
    fetchMock.mockImplementation((url) => {
      if (url.includes('/crm/leads/summary')) return json({ data: summary });
      if (url.includes('/crm/leads'))
        return json(page([lead], { hasMore: true, nextCursor: 'c2' }));
      if (url.includes('/crm/follow-ups')) return json(page([followUp({})]));
      if (url.includes('/crm/site-visits')) return json(page([]));
      if (url.includes('/crm/lead-sources')) return json({ data: sources });
      if (url.includes('/crm/assignable-members')) return json({ data: [NEHA] });
      if (url.includes('/organization/projects')) return json(page([project]));
      return json({ error: { code: 'NOT_FOUND', message: 'x' } }, 404);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the pipeline and the leads table without accessibility violations', async () => {
    const { container } = render(wrap(<CrmHome />));
    expect(await screen.findByRole('button', { name: 'New: 7 leads' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Overdue follow-ups: 2 overdue' }),
    ).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: /Leads/ });
    expect(within(table).getByText('Ravi Patel')).toBeInTheDocument();
    expect(within(table).getByText('Contacted')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Load more leads' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Follow-ups/ })).toHaveTextContent('3');
    await expectNoA11yViolations(container);
  });

  it('sends every filter to the server', async () => {
    const user = userEvent.setup();
    render(wrap(<CrmHome />));
    await screen.findByRole('table', { name: /Leads/ });
    expect(leadsUrls().at(-1)).not.toContain('status=');

    // A pipeline card filters by its status (pressing it again clears the filter).
    const contacted = await screen.findByRole('button', { name: 'Contacted: 4 leads' });
    await user.click(contacted);
    expect(contacted).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => {
      expect(leadsUrls().at(-1)).toContain('status=CONTACTED');
    });

    // Status multi-select adds another status.
    await user.click(screen.getByRole('button', { name: /^Status/ }));
    await user.click(await screen.findByRole('option', { name: 'New' }));
    await waitFor(() => {
      expect(leadsUrls().at(-1)).toContain('status=CONTACTED,NEW');
    });
    await user.keyboard('{Escape}');

    // Assignee, follow-up and source selects.
    await user.click(screen.getByRole('combobox', { name: 'Filter by assignee' }));
    await user.click(await screen.findByRole('option', { name: 'Unassigned' }));
    await waitFor(() => {
      expect(leadsUrls().at(-1)).toContain('assignee=unassigned');
    });
    await user.click(screen.getByRole('combobox', { name: 'Filter by follow-up' }));
    await user.click(await screen.findByRole('option', { name: 'Overdue' }));
    await waitFor(() => {
      expect(leadsUrls().at(-1)).toContain('followUp=overdue');
    });
    await user.click(screen.getByRole('combobox', { name: 'Filter by source' }));
    await user.click(await screen.findByRole('option', { name: 'Website' }));
    await waitFor(() => {
      expect(leadsUrls().at(-1)).toContain(`sourceId=${sources[1]!.id}`);
    });

    // Search is debounced and sent as q.
    await user.type(screen.getByRole('searchbox', { name: 'Search leads' }), 'ravi');
    await waitFor(() => {
      expect(leadsUrls().at(-1)).toContain('q=ravi');
    });
    const last = leadsUrls().at(-1) ?? '';
    expect(last).toContain('status=CONTACTED,NEW');
    expect(last).toContain('assignee=unassigned');

    // Reset clears every filter.
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      expect(leadsUrls().at(-1)).not.toContain('q=');
    });
    expect(leadsUrls().at(-1)).not.toContain('status=');
  });

  it('opens follow-ups from the "Due today" card and the project scope narrows the pipeline', async () => {
    const user = userEvent.setup();
    render(wrap(<CrmHome />));
    await screen.findByRole('table', { name: /Leads/ });

    await user.click(await screen.findByRole('button', { name: 'Follow-ups today: 1 due today' }));
    await waitFor(() => {
      expect(leadsUrls().at(-1)).toContain('followUp=today');
    });

    await user.click(await screen.findByRole('combobox', { name: 'Project' }));
    await user.click(await screen.findByRole('option', { name: 'Skyline Residency' }));
    await waitFor(() => {
      expect(calledUrls(fetchMock, '/crm/leads/summary').at(-1)).toContain(
        `projectId=${project.id}`,
      );
    });
    expect(leadsUrls().at(-1)).toContain(`projectId=${project.id}`);

    await user.click(screen.getByRole('tab', { name: /Follow-ups/ }));
    expect(await screen.findByText('Share the price sheet')).toBeInTheDocument();
    expect(calledUrls(fetchMock, '/crm/follow-ups').at(-1)).toContain('scope=mine');
    expect(screen.getByText(/Follow-ups are listed for all projects/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Everyone’s' }));
    await waitFor(() => {
      expect(calledUrls(fetchMock, '/crm/follow-ups').at(-1)).toContain('scope=all');
    });
  });

  it('opens the new-lead dialog on /crm/leads/new and returns to /crm on cancel', async () => {
    const user = userEvent.setup();
    render(wrap(<CrmHome startCreating />));
    const dialog = await screen.findByRole('dialog', { name: 'New lead' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(router.replace).toHaveBeenCalledWith('/o/sunrise-builders/crm');
  });

  it('tells members without any CRM permission that leads are not available', () => {
    render(wrap(<CrmHome />, 'READ_ONLY', { permissions: ['project.view'] }));
    expect(screen.getByText('You do not have access to leads')).toBeInTheDocument();
    expect(calledUrls(fetchMock, '/crm/')).toEqual([]);
  });

  it('hides "New lead" from members who cannot create leads', async () => {
    render(wrap(<CrmHome />, 'READ_ONLY'));
    await screen.findByRole('table', { name: /Leads/ });
    expect(screen.queryByRole('button', { name: /New lead/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Lead sources/ })).toBeNull();
  });
});
