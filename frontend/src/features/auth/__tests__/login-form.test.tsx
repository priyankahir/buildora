import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/a11y';
import { LoginForm } from '../login-form';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, push: vi.fn() }) }));

function renderLogin(next: `/${string}` | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LoginForm next={next as never} />
    </QueryClientProvider>,
  );
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('LoginForm', () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    replace.mockReset();
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates before calling the API', async () => {
    const user = userEvent.setup();
    renderLogin();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Email is required')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows one generic message for bad credentials and clears the password', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      json(401, { error: { code: 'INVALID_CREDENTIALS', message: 'x' } }),
    );
    renderLogin();
    await user.type(screen.getByLabelText(/email/i), 'asha@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'wrong password!');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.');
    expect(screen.getByLabelText(/^password/i)).toHaveValue('');
  });

  it('goes to the last-used workspace after signing in', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        url.endsWith('/auth/login')
          ? json(200, {
              data: {
                id: 'u1',
                email: 'asha@example.com',
                fullName: 'Asha',
                emailVerified: true,
                lastOrganizationId: 'o2',
              },
            })
          : json(200, {
              data: [
                { id: 'o1', name: 'One', slug: 'one', status: 'ACTIVE', memberId: 'm1' },
                { id: 'o2', name: 'Two', slug: 'two', status: 'ACTIVE', memberId: 'm2' },
              ],
            }),
      ),
    );
    renderLogin();
    await user.type(screen.getByLabelText(/email/i), 'asha@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith('/o/two/dashboard');
    });
  });

  it('has no detectable accessibility violations', async () => {
    const { container } = renderLogin();
    await expectNoA11yViolations(container);
  });
});

describe('LoginForm — two-factor step', () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    replace.mockReset();
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function passwordStep(user: ReturnType<typeof userEvent.setup>) {
    renderLogin();
    await user.type(screen.getByLabelText(/email/i), 'asha@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    return screen.findByLabelText(/6-digit code/i);
  }

  it('asks for the code after a correct password, then signs in', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((url, init) => {
      if (url.endsWith('/auth/login'))
        return Promise.resolve(json(200, { data: { mfaRequired: true } }));
      if (url.endsWith('/auth/mfa/verify')) {
        expect(JSON.parse(String(init?.body))).toEqual({ code: '123456' });
        return Promise.resolve(
          json(200, {
            data: {
              id: 'u1',
              email: 'asha@example.com',
              fullName: 'Asha',
              emailVerified: true,
              mfaEnabled: true,
              lastOrganizationId: 'o1',
            },
          }),
        );
      }
      return Promise.resolve(
        json(200, {
          data: [{ id: 'o1', name: 'One', slug: 'one', status: 'ACTIVE', memberId: 'm1' }],
        }),
      );
    });
    const code = await passwordStep(user);
    await user.type(code, '123 456');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith('/o/one/dashboard');
    });
  });

  it('explains a wrong code and lets the user switch to a recovery code', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        url.endsWith('/auth/login')
          ? json(200, { data: { mfaRequired: true } })
          : json(400, { error: { code: 'INVALID_MFA_CODE', message: 'x' } }),
      ),
    );
    const code = await passwordStep(user);
    await user.type(code, '000000');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not valid');

    await user.click(screen.getByRole('button', { name: /use a recovery code/i }));
    expect(screen.getByLabelText(/recovery code/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText(/recovery code (is required|like)/i)).toBeInTheDocument();
  });

  it('goes back to the password step when the sign-in expired', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        url.endsWith('/auth/login')
          ? json(200, { data: { mfaRequired: true } })
          : json(400, { error: { code: 'MFA_CHALLENGE_EXPIRED', message: 'x' } }),
      ),
    );
    const code = await passwordStep(user);
    await user.type(code, '123456');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/sign in again/i);
  });

  it('the code step has no detectable accessibility violations', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(json(200, { data: { mfaRequired: true } }));
    await passwordStep(user);
    await expectNoA11yViolations(document.body);
  });
});
