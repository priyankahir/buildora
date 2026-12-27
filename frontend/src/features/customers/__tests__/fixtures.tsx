import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { Mock } from 'vitest';
import type {
  CustomerDetailDto,
  CustomerDto,
  CustomerKycDto,
  DuplicateCustomerMatchDto,
  PermissionKey,
} from '@buildora/shared';
import { TooltipProvider } from '@/components/ui/tooltip';
import { sampleWorkspace } from '@/features/preview/sample-data';
import { WorkspaceProvider, type WorkspaceValue } from '@/features/workspace/workspace-context';

export const CUSTOMER_ID = '01900000-0000-7000-8000-0000000000c1';
export const OTHER_CUSTOMER_ID = '01900000-0000-7000-8000-0000000000c2';
export const FULL_PAN = 'ABCPE1234F';

export const kyc: CustomerKycDto = {
  status: 'PENDING',
  panMasked: 'XXXXXX234F',
  aadhaarMasked: 'XXXX-XXXX-9012',
  rejectionReason: null,
  verifiedBy: null,
  verifiedAt: null,
  version: 2,
  updatedAt: '2026-12-26T06:00:00.000Z',
};

export const customerRow: CustomerDto = {
  id: CUSTOMER_ID,
  customerCode: 'CUS-00001',
  fullName: 'Ravi Patel',
  phone: '98123 45678',
  alternatePhone: null,
  email: 'ravi@example.com',
  dateOfBirth: '1990-05-14',
  occupation: 'Engineer',
  addressLine: '12 Lake Road',
  city: 'Ahmedabad',
  state: 'Gujarat',
  pincode: '380015',
  notes: null,
  kycStatus: 'PENDING',
  archivedAt: null,
  createdBy: { id: 'm1', name: 'Priya Shah' },
  version: 3,
  createdAt: '2026-12-26T05:00:00.000Z',
};

export const customerDetail: CustomerDetailDto = {
  ...customerRow,
  kyc,
  leads: [
    {
      id: '01900000-0000-7000-8000-0000000000l1',
      fullName: 'Ravi Patel',
      status: 'NEGOTIATION',
      projectName: 'Skyline Residency',
      canView: true,
    },
    {
      id: '01900000-0000-7000-8000-0000000000l2',
      fullName: 'Ravi P.',
      status: 'LOST',
      projectName: null,
      canView: false,
    },
  ],
};

export const duplicateMatch: DuplicateCustomerMatchDto = {
  id: OTHER_CUSTOMER_ID,
  customerCode: 'CUS-00007',
  fullName: 'Ravi Kumar Patel',
  matchedOn: ['phone'],
};

/** The sample organization with an exact set of organization-wide permissions. */
export function workspaceWith(permissions: PermissionKey[]): WorkspaceValue {
  const base = sampleWorkspace('ORG_OWNER');
  return { ...base, context: { ...base.context, permissions } };
}

export const OWNER = sampleWorkspace('ORG_OWNER');
/** customer.view/create/edit but NOT customer.kyc.view. */
export const SALES_EXECUTIVE = sampleWorkspace('SALES_EXECUTIVE');

export function json(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}

export function apiError(status: number, code: string, message = 'Request failed') {
  return json({ error: { code, message } }, status);
}

export type FetchMock = Mock<(url: string, init?: RequestInit) => Promise<Response>>;

export interface Call {
  method: string;
  path: string;
  params: URLSearchParams;
  body: unknown;
}

/** The API calls made so far, parsed. */
export function calls(fetchMock: FetchMock): Call[] {
  return fetchMock.mock.calls.map(([url, init]) => {
    const parsed = new URL(url, 'http://buildora.test');
    return {
      method: init?.method ?? 'GET',
      path: parsed.pathname.replace('/api/v1/organization', ''),
      params: parsed.searchParams,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    };
  });
}

export function renderWithProviders(
  ui: ReactElement,
  { workspace = OWNER }: { workspace?: WorkspaceValue } = {},
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WorkspaceProvider value={workspace}>{ui}</WorkspaceProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}
