import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildingDto, InventoryCellDto, ProjectDto, UnitDto } from '@buildora/shared';
import { TooltipProvider } from '@/components/ui/tooltip';
import { sampleWorkspace } from '@/features/preview/sample-data';
import { WorkspaceProvider } from '@/features/workspace/workspace-context';
import { expectNoA11yViolations } from '@/test/a11y';
import { ProjectDetail } from '../project-detail';
import { ProjectsList } from '../projects-list';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/o/sunrise-builders/projects',
}));

const counts = { AVAILABLE: 6, BLOCKED: 1, ON_HOLD: 0, BOOKED: 2, SOLD: 1, NOT_FOR_SALE: 0 };
const project: ProjectDto = {
  id: '01900000-0000-7000-8000-000000000001',
  code: 'SKY',
  name: 'Skyline Residency',
  projectType: 'RESIDENTIAL',
  status: 'UNDER_CONSTRUCTION',
  addressLine: null,
  city: 'Ahmedabad',
  state: 'Gujarat',
  pincode: null,
  reraNumber: 'PR/GJ/123',
  launchDate: null,
  expectedCompletionDate: '2028-03-31',
  description: null,
  archivedAt: null,
  version: 1,
  createdAt: '2026-12-25T10:00:00.000Z',
  unitCounts: counts,
  buildingCount: 1,
};
const building: BuildingDto = {
  id: '01900000-0000-7000-8000-0000000000b1',
  projectId: project.id,
  name: 'Tower A',
  code: 'A',
  kind: 'TOWER',
  floors: [
    { id: 'f0', level: 0, name: 'Ground' },
    { id: 'f1', level: 1, name: '1st' },
  ],
  unitCount: 2,
};
const cells: InventoryCellDto[] = [
  {
    id: 'u1',
    unitNumber: '101',
    floorId: 'f1',
    status: 'AVAILABLE',
    unitType: 'APARTMENT',
    configuration: '2BHK',
    listPrice: '4500000.00',
  },
  {
    id: 'u2',
    unitNumber: '102',
    floorId: 'f1',
    status: 'BOOKED',
    unitType: 'APARTMENT',
    configuration: '3BHK',
    listPrice: '6500000.00',
  },
];
const unit: UnitDto = {
  id: 'u1',
  projectId: project.id,
  buildingId: building.id,
  buildingName: 'Tower A',
  floorId: 'f1',
  floorLevel: 1,
  unitNumber: '101',
  unitType: 'APARTMENT',
  configuration: '2BHK',
  carpetArea: '650.000',
  builtUpArea: null,
  superBuiltUpArea: '1050.000',
  plotArea: null,
  areaUnit: 'SQFT',
  facing: 'EAST',
  basePrice: '4200000.00',
  baseGstRate: '5.00',
  charges: [
    {
      id: 'c1',
      chargeType: 'PARKING',
      label: 'Covered parking',
      amount: '300000.00',
      gstRate: '0.00',
    },
  ],
  listPrice: '4500000.00',
  floorPrice: null,
  status: 'AVAILABLE',
  statusReason: null,
  notes: null,
  version: 1,
  updatedAt: '2026-12-25T10:00:00.000Z',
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
      <TooltipProvider>
        <WorkspaceProvider value={sampleWorkspace('ORG_OWNER')}>{children}</WorkspaceProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

describe('projects screens', () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=t; path=/';
    fetchMock.mockReset();
    fetchMock.mockImplementation((url) => {
      if (url.includes('/inventory')) return json({ data: cells });
      if (url.includes('/buildings')) return json({ data: [building] });
      if (url.includes('/units/u1')) return json({ data: unit });
      if (url.includes(`/projects/${project.id}`)) return json({ data: project });
      if (url.includes('/projects'))
        return json({ data: [project], meta: { pageSize: 100, hasMore: false, nextCursor: null } });
      return json({ error: { code: 'NOT_FOUND', message: 'x' } }, 404);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists projects as cards with unit counts and a create button for owners', async () => {
    const { container } = render(wrap(<ProjectsList />));
    const card = await screen.findByRole('link', { name: /Skyline Residency/ });
    expect(within(card).getByText('10')).toBeInTheDocument(); // total units
    expect(within(card).getByText('30% sold')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /new project/i })).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('shows the floor-by-floor availability chart and opens a unit', async () => {
    const user = userEvent.setup();
    render(wrap(<ProjectDetail projectId={project.id} />));
    expect(await screen.findByRole('heading', { name: 'Skyline Residency' })).toBeInTheDocument();
    const tile = await screen.findByRole('button', { name: /Unit 101, Available/ });
    expect(screen.getByRole('button', { name: /Unit 102, Booked/ })).toBeInTheDocument();
    await user.click(tile);
    const drawer = await screen.findByRole('dialog');
    expect(await within(drawer).findByText('Covered parking')).toBeInTheDocument();
    expect(within(drawer).getAllByText('₹45,00,000.00').length).toBeGreaterThan(0);
  });

  it('opens the create dialog on /projects/new and returns to the list on cancel', async () => {
    const user = userEvent.setup();
    router.replace.mockClear();
    render(wrap(<ProjectsList startCreating />));
    const dialog = await screen.findByRole('dialog', { name: /project/i });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(router.replace).toHaveBeenCalledWith('/o/sunrise-builders/projects');
  });

  it('treats a malformed project id in the address as "not found"', async () => {
    fetchMock.mockImplementation(() =>
      json({ error: { code: 'VALIDATION_FAILED', message: 'Some fields are invalid.' } }, 400),
    );
    render(wrap(<ProjectDetail projectId="new" />));
    expect(await screen.findByText('Project not found')).toBeInTheDocument();
  });

  it('switches to the buildings tab', async () => {
    const user = userEvent.setup();
    render(wrap(<ProjectDetail projectId={project.id} />));
    await user.click(await screen.findByRole('tab', { name: /Buildings/ }));
    expect(await screen.findByText('Ground – 1st')).toBeInTheDocument();
  });
});
