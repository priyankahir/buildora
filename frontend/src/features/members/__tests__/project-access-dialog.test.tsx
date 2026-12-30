import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberDto, RoleDto } from '@buildora/shared';
import { sampleWorkspace } from '@/features/preview/sample-data';
import { WorkspaceProvider } from '@/features/workspace/workspace-context';
import { ProjectAccessDialog } from '../project-access-dialog';

const ACTIVE_ID = '01900000-0000-7000-8000-000000000001';
const ARCHIVED_ID = '01900000-0000-7000-8000-000000000002';
const ROLE_ID = '01900000-0000-7000-8000-0000000000r1';

const role: RoleDto = {
  id: ROLE_ID,
  name: 'Site viewer',
  description: null,
  isSystem: false,
  systemKey: null,
  permissions: ['project.view'],
  memberCount: 1,
};

// Access to an archived project: the active-projects list does not include it.
const member: MemberDto = {
  id: 'm2',
  userId: 'u2',
  fullName: 'Ravi Patel',
  email: 'ravi@example.com',
  status: 'ACTIVE',
  roles: [],
  roleIds: [],
  projectGrants: [
    {
      projectId: ARCHIVED_ID,
      projectName: 'Old Tower',
      roleIds: [ROLE_ID],
      roles: ['Site viewer'],
    },
  ],
  joinedAt: null,
};

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}

function wrap(children: ReactNode) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WorkspaceProvider value={sampleWorkspace('ORG_OWNER')}>{children}</WorkspaceProvider>
    </QueryClientProvider>
  );
}

describe('ProjectAccessDialog', () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    fetchMock.mockImplementation((url, init) => {
      if (url.includes('/project-roles') && init?.method === 'PUT') {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return json({
        data: [{ id: ACTIVE_ID, name: 'Skyline', code: 'SKY' }],
        meta: { pageSize: 100, hasMore: false, nextCursor: null },
      });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('can remove access to an archived project that the project list leaves out', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(wrap(<ProjectAccessDialog member={member} roles={[role]} onClose={onClose} />));
    const dialog = await screen.findByRole('dialog');
    // The archived project is still selectable (and pre-selected) …
    expect(await within(dialog).findByRole('combobox', { name: 'Project' })).toHaveTextContent(
      'Old Tower',
    );
    // … so unticking its role and saving removes the access.
    await user.click(within(dialog).getByRole('combobox', { name: 'Roles: Site viewer' }));
    await user.click(await within(dialog).findByRole('option', { name: 'Site viewer' }));
    await user.keyboard('{Escape}');
    await user.click(within(dialog).getByRole('button', { name: 'Remove access' }));
    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ projectId: ARCHIVED_ID, roleIds: [] });
  });

  it('picks roles from the multi-select by searching their names (ids stay internal)', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const noGrants = { ...member, projectGrants: [] };
    render(wrap(<ProjectAccessDialog member={noGrants} roles={[role]} onClose={onClose} />));
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('combobox', { name: 'Project' }));
    await user.click(await screen.findByRole('option', { name: /Skyline/ }));

    await user.click(within(dialog).getByRole('combobox', { name: 'Roles' }));
    // The panel renders inside the dialog (patched package), so its search field gets focus.
    const search = await within(dialog).findByPlaceholderText('Search roles…');
    await user.type(search, 'site');
    expect(search).toHaveValue('site');
    expect(search).toHaveFocus();
    await user.click(await within(dialog).findByRole('option', { name: 'Site viewer' }));
    // The dialog stays open and the field's name now carries the chosen role.
    expect(dialog).toBeInTheDocument();
    expect(
      within(dialog).getByRole('combobox', { name: 'Roles: Site viewer' }),
    ).toBeInTheDocument();
  });

  it('filters roles by name, not by their ids', async () => {
    const user = userEvent.setup();
    const sales: RoleDto = { ...role, id: '01900000-0000-7000-8000-0000000000r2', name: 'Sales' };
    const noGrants = { ...member, projectGrants: [] };
    render(wrap(<ProjectAccessDialog member={noGrants} roles={[role, sales]} onClose={vi.fn()} />));
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('combobox', { name: 'Project' }));
    await user.click(await screen.findByRole('option', { name: /Skyline/ }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Roles' }));
    await user.type(await within(dialog).findByPlaceholderText('Search roles…'), 'sal');
    expect(within(dialog).getByRole('option', { name: 'Sales' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('option', { name: 'Site viewer' })).not.toBeInTheDocument();
  });
});
