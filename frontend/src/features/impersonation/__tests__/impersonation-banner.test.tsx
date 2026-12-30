import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleWorkspace } from '@/features/preview/sample-data';
import { WorkspaceProvider, type WorkspaceValue } from '@/features/workspace/workspace-context';
import { ImpersonationBanner } from '../impersonation-banner';

const session = {
  id: 's1',
  actorMemberId: 'm-owner',
  actorName: 'Olivia Owner',
  targetMemberId: 'm1',
  targetName: 'Sam Sales',
  startedAt: '2026-12-30T10:00:00.000Z',
  expiresAt: '2026-12-30T10:30:00.000Z',
};

function wrap(children: ReactNode, workspace: WorkspaceValue) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <WorkspaceProvider value={workspace}>{children}</WorkspaceProvider>
    </QueryClientProvider>
  );
}

describe('ImpersonationBanner', () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is hidden when nobody is viewing as someone else', () => {
    const { container } = render(wrap(<ImpersonationBanner />, sampleWorkspace('ORG_OWNER')));
    expect(container).toBeEmptyDOMElement();
  });

  it('says who is viewed as, that it is read-only and when it ends, and stops on request', async () => {
    const user = userEvent.setup();
    const workspace = sampleWorkspace('SALES_EXECUTIVE');
    render(
      wrap(<ImpersonationBanner />, {
        ...workspace,
        context: { ...workspace.context, impersonation: session },
      }),
    );
    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent('Viewing as Sam Sales — read-only.');
    expect(banner).toHaveTextContent('Ends at 4:00 pm'); // 10:30 UTC in Asia/Kolkata
    await user.click(screen.getByRole('button', { name: 'Stop viewing' }));
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/v1/organization/impersonation');
    expect(init?.method).toBe('DELETE');
  });
});
