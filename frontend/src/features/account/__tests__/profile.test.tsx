import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeDto } from '@buildora/shared';
import { sampleWorkspace } from '@/features/preview/sample-data';
import { WorkspaceProvider } from '@/features/workspace/workspace-context';
import { expectNoA11yViolations } from '@/test/a11y';
import { initialsOf, MyProfile } from '../my-profile';

const me: MeDto = {
  id: 'u1',
  email: 'priya@sunrise.example',
  fullName: 'Priya Shah',
  phone: null,
  emailVerified: true,
  mfaEnabled: false,
  lastOrganizationId: null,
  createdAt: '2026-03-10T05:30:00.000Z',
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

type FetchMock = ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>;

/** Answers the account endpoints; PATCH /me echoes the saved profile. */
function mockAccountApi(fetchMock: FetchMock, options: { meStatus?: number } = {}) {
  let current = { ...me };
  fetchMock.mockImplementation((url, init) => {
    const method = init?.method ?? 'GET';
    if (url.endsWith('/me') && method === 'PATCH') {
      const body = JSON.parse(String(init?.body)) as { fullName: string; phone?: string | null };
      current = { ...current, fullName: body.fullName, phone: body.phone ?? null };
      return Promise.resolve(json(200, { data: current }));
    }
    if (url.endsWith('/me')) {
      return Promise.resolve(
        options.meStatus
          ? json(options.meStatus, { error: { code: 'INTERNAL', message: 'x', requestId: 'r1' } })
          : json(200, { data: current }),
      );
    }
    if (url.endsWith('/me/sessions')) {
      return Promise.resolve(
        json(200, {
          data: [
            {
              id: 's1',
              createdAt: '2026-12-01T05:30:00.000Z',
              lastSeenAt: '2026-12-25T05:30:00.000Z',
              ip: '2001:0db8:85a3:0000:0000:8a2e:0370:7334',
              userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0',
              current: true,
            },
            {
              id: 's2',
              createdAt: '2026-12-02T05:30:00.000Z',
              lastSeenAt: '2026-12-20T05:30:00.000Z',
              ip: '10.0.0.2',
              userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1',
              current: false,
            },
          ],
        }),
      );
    }
    if (url.endsWith('/me/mfa')) {
      return Promise.resolve(
        json(200, { data: { enabled: false, enabledAt: null, recoveryCodesRemaining: 0 } }),
      );
    }
    return Promise.resolve(json(404, { error: { code: 'NOT_FOUND', message: 'Not found' } }));
  });
}

function renderProfile() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={client}>
      <WorkspaceProvider value={sampleWorkspace('SALES_EXECUTIVE')}>
        <MyProfile />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { ...utils, client };
}

describe('My profile', () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the summary, profile form and security sections', async () => {
    mockAccountApi(fetchMock);
    renderProfile();
    expect(screen.getByRole('heading', { level: 1, name: 'My profile' })).toBeInTheDocument();
    const summary = await screen.findByRole('region', { name: 'Profile summary' });
    expect(within(summary).getByText('Priya Shah')).toBeInTheDocument();
    expect(within(summary).getByText('PS')).toBeInTheDocument();
    expect(within(summary).getByText(/Member since 10 Mar 2026/)).toBeInTheDocument();
    expect(within(summary).getByText('Verified')).toBeInTheDocument();
    expect(within(summary).getByRole('list', { name: 'Your roles' })).toHaveTextContent(
      'Sales Executive',
    );

    expect(screen.getByLabelText(/full name/i)).toHaveValue('Priya Shah');
    expect(screen.getByLabelText(/^email/i)).toHaveAttribute('readonly');
    expect(screen.getByLabelText(/^email/i)).toHaveValue('priya@sunrise.example');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();

    expect(screen.getByRole('heading', { name: 'Security' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Change password' })).toBeInTheDocument();
    expect(await screen.findByText('Chrome on Windows')).toBeInTheDocument();
    expect(screen.getByText('This device')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out Safari on iOS' })).toBeInTheDocument();
    expect(await screen.findByText('Off')).toBeInTheDocument();
  });

  it('validates with the shared schema before calling the API', async () => {
    const user = userEvent.setup();
    mockAccountApi(fetchMock);
    renderProfile();
    const name = await screen.findByLabelText(/full name/i);
    await user.clear(name);
    await user.type(name, 'P');
    await user.type(screen.getByLabelText(/^phone/i), 'call me');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Use at least 2 characters')).toBeInTheDocument();
    expect(
      screen.getByText('Use digits, spaces or dashes, with an optional leading +'),
    ).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });

  it('saves name and phone with PATCH /me (CSRF header) and updates the summary', async () => {
    const user = userEvent.setup();
    mockAccountApi(fetchMock);
    renderProfile();
    const name = await screen.findByLabelText(/full name/i);
    await user.clear(name);
    await user.type(name, '  Priya R. Shah ');
    await user.type(screen.getByLabelText(/^phone/i), '+91 98765-43210');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true);
    });
    const [url, init] = fetchMock.mock.calls.find(([, i]) => i?.method === 'PATCH')!;
    expect(url).toMatch(/\/me$/);
    expect(JSON.parse(String(init?.body))).toEqual({
      fullName: 'Priya R. Shah',
      phone: '+91 98765-43210',
    });
    expect((init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('t');

    const summary = screen.getByRole('region', { name: 'Profile summary' });
    expect(await within(summary).findByText('Priya R. Shah')).toBeInTheDocument();
    expect(within(summary).getByText('PS')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    });
  });

  it('shows server field errors next to the field', async () => {
    const user = userEvent.setup();
    mockAccountApi(fetchMock);
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url, init) =>
      init?.method === 'PATCH'
        ? Promise.resolve(
            json(422, {
              error: {
                code: 'VALIDATION_FAILED',
                message: 'Check the highlighted fields',
                details: [{ field: 'phone', message: 'Enter a valid phone number' }],
              },
            }),
          )
        : base(url, init),
    );
    renderProfile();
    await user.type(await screen.findByLabelText(/^phone/i), '9876543210');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter a valid phone number')).toBeInTheDocument();
  });

  it('shows an error state with retry when the profile cannot load', async () => {
    mockAccountApi(fetchMock, { meStatus: 500 });
    renderProfile();
    expect(await screen.findByText(/could not load your profile/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('has no detectable accessibility violations', async () => {
    mockAccountApi(fetchMock);
    const { container } = renderProfile();
    await screen.findByText('Chrome on Windows');
    await screen.findByText('Off');
    await expectNoA11yViolations(container);
  });

  it('builds initials from the first and last name', () => {
    expect(initialsOf('Asha R. Mehta')).toBe('AM');
    expect(initialsOf('  priya ')).toBe('P');
    expect(initialsOf('')).toBe('?');
  });
});
