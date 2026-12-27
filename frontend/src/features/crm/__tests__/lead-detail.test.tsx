import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FollowUpDto, LeadActivityDto, LeadDto } from '@buildora/shared';
import { expectNoA11yViolations } from '@/test/a11y';
import { LeadDetail } from '../lead-detail';
import {
  LEAD_ID,
  NEHA,
  activity,
  followUp,
  json,
  lastBody,
  lead,
  noContent,
  page,
  project,
  wrap,
  type Role,
} from './crm-fixtures';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/o/sunrise-builders/crm/leads/x',
}));

const myCall = activity({
  id: 'act-call',
  type: 'CALL',
  body: 'Spoke to Ravi, wants a 2BHK.',
  canDelete: true,
});
const othersNote = activity({
  id: 'act-note',
  type: 'NOTE',
  body: 'Prefers east facing.',
  createdBy: NEHA,
  canDelete: false,
});
const statusEntry = activity({
  id: 'act-status',
  type: 'STATUS_CHANGE',
  body: 'New → Contacted',
  canDelete: false,
});

function setup(
  fetchMock: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>,
  options: { lead?: LeadDto; activities?: LeadActivityDto[]; followUps?: FollowUpDto[] } = {},
) {
  const current = options.lead ?? lead;
  fetchMock.mockImplementation((url, init) => {
    if (init?.method === 'DELETE') return noContent();
    if (url.includes('/activities') && init?.method === 'POST') {
      return json({ data: activity({ id: 'act-new' }) }, 201);
    }
    if (url.includes('/activities')) {
      return json(page(options.activities ?? [myCall, othersNote, statusEntry]));
    }
    if (url.includes('/follow-ups')) return json({ data: options.followUps ?? [] });
    if (url.includes('/site-visits')) return json({ data: [] });
    if (url.includes(`/crm/leads/${LEAD_ID}`)) return json({ data: current });
    return json({ error: { code: 'NOT_FOUND', message: 'Not found.' } }, 404);
  });
}

function renderAs(role: Role) {
  return render(wrap(<LeadDetail leadId={LEAD_ID} />, role));
}

// Whole screens + axe are slow when CI runs many test files in parallel.
describe('LeadDetail', { timeout: 15_000 }, () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    router.push.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows every action to an owner, with no accessibility violations', async () => {
    const user = userEvent.setup();
    setup(fetchMock, { followUps: [followUp({})] });
    const { container } = renderAs('ORG_OWNER');
    expect(await screen.findByRole('heading', { name: 'Ravi Patel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Change status/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Edit$/ })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Log activity' })).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: /Mark follow-up with Ravi Patel done/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Call 98123 45678/ })).toHaveAttribute(
      'href',
      'tel:+919812345678',
    );
    await expectNoA11yViolations(container);

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: /assign/i })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: /Convert to customer/ })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: /Delete lead/ })).toBeInTheDocument();
  });

  it('hides every change for a read-only member', async () => {
    setup(fetchMock, { followUps: [followUp({})] });
    renderAs('READ_ONLY');
    expect(await screen.findByRole('heading', { name: 'Ravi Patel' })).toBeInTheDocument();
    await screen.findByText('Spoke to Ravi, wants a 2BHK.');
    expect(screen.queryByRole('button', { name: /Change status/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    expect(screen.queryByRole('form', { name: 'Log activity' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Schedule/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Mark follow-up/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Convert to customer/ })).toBeNull();
  });

  it('lets a sales executive work the lead but not assign or delete it', async () => {
    const user = userEvent.setup();
    setup(fetchMock);
    renderAs('SALES_EXECUTIVE');
    expect(await screen.findByRole('heading', { name: 'Ravi Patel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Change status/ })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Log activity' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /assign/i })).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: /Delete lead/ })).toBeNull();
    expect(within(menu).getByRole('menuitem', { name: /Schedule follow-up/ })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: /Convert to customer/ })).toBeInTheDocument();
  });

  it('judges actions by the lead’s project for project-scoped roles', async () => {
    const inSkyline = { ...lead, project: { id: project.id, code: 'SKY', name: project.name } };
    setup(fetchMock, { lead: inSkyline });
    render(
      wrap(<LeadDetail leadId={LEAD_ID} />, 'READ_ONLY', {
        projectPermissions: { [project.id]: ['crm.lead.edit'] },
      }),
    );
    expect(await screen.findByRole('button', { name: /Change status/ })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Log activity' })).toBeInTheDocument();
  });

  it('does not offer project-scoped actions on a lead of another project', async () => {
    setup(fetchMock, { lead: { ...lead, project: { id: LEAD_ID, code: 'OTH', name: 'Other' } } });
    render(
      wrap(<LeadDetail leadId={LEAD_ID} />, 'READ_ONLY', {
        projectPermissions: { [project.id]: ['crm.lead.edit'] },
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Ravi Patel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Change status/ })).toBeNull();
  });

  it('offers delete only on the timeline entries the API allows', async () => {
    const user = userEvent.setup();
    setup(fetchMock);
    renderAs('ORG_OWNER');
    await screen.findByText('Spoke to Ravi, wants a 2BHK.');
    const timeline = screen.getByRole('list', { name: 'Activity, newest first' });
    const deletes = within(timeline).getAllByRole('button', { name: /^Delete / });
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toHaveAccessibleName(/Delete call entry/);

    await user.click(deletes[0]!);
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Delete entry' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            init?.method === 'DELETE' && url.endsWith(`/crm/leads/${LEAD_ID}/activities/act-call`),
        ),
      ).toBe(true);
    });
  });

  it('never offers delete to someone who cannot edit the lead', async () => {
    setup(fetchMock, { activities: [{ ...myCall }] });
    renderAs('READ_ONLY');
    await screen.findByText('Spoke to Ravi, wants a 2BHK.');
    expect(screen.queryByRole('button', { name: /^Delete / })).toBeNull();
  });

  it('logs a call from the timeline', async () => {
    const user = userEvent.setup();
    setup(fetchMock, { lead: { ...lead, status: 'NEW' } });
    renderAs('ORG_OWNER');
    const form = await screen.findByRole('form', { name: 'Log activity' });
    await user.click(within(form).getByRole('radio', { name: 'Call' }));
    expect(within(form).getByText(/moves the new lead to “Contacted”/)).toBeInTheDocument();
    await user.type(within(form).getByRole('textbox', { name: /What happened/ }), 'Interested');
    await user.click(within(form).getByRole('button', { name: 'Log call' }));
    await waitFor(() => {
      expect(lastBody(fetchMock, '/activities', 'POST')).toEqual({
        type: 'CALL',
        body: 'Interested',
      });
    });
  });

  it('says so when the lead does not exist or is not visible', async () => {
    fetchMock.mockImplementation(() =>
      json({ error: { code: 'NOT_FOUND', message: 'Lead not found.' } }, 404),
    );
    renderAs('ORG_OWNER');
    expect(await screen.findByText('Lead not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to leads' })).toHaveAttribute(
      'href',
      '/o/sunrise-builders/crm',
    );
  });
});
