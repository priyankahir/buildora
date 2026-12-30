import {
  getSystemRoleTemplate,
  type MyOrganizationDto,
  type PermissionKey,
} from '@buildora/shared';
import type { WorkspaceValue } from '@/features/workspace/workspace-context';

/** SAMPLE DATA for the development preview only — never used by real screens. */

export const sampleOrganizations: MyOrganizationDto[] = [
  {
    id: '0193f5a8-0000-7000-8000-000000000001',
    name: 'Sunrise Builders',
    slug: 'sunrise-builders',
    status: 'ACTIVE',
    isSample: false,
    memberId: 'm1',
  },
  {
    id: '0193f5a8-0000-7000-8000-000000000002',
    name: 'Green Valley Developers',
    slug: 'green-valley',
    status: 'ACTIVE',
    isSample: false,
    memberId: 'm2',
  },
  {
    id: '0193f5a8-0000-7000-8000-000000000003',
    name: 'Skyline Infra',
    slug: 'skyline-infra',
    status: 'ACTIVE',
    isSample: false,
    memberId: 'm3',
  },
];

export function sampleWorkspace(
  roleKey: 'ORG_OWNER' | 'SALES_EXECUTIVE' | 'READ_ONLY',
): WorkspaceValue {
  const role = getSystemRoleTemplate(roleKey);
  const org = sampleOrganizations[0]!;
  return {
    organizations: sampleOrganizations,
    user: { fullName: 'Priya Shah', email: 'priya@sunrise.example' },
    context: {
      organization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
        legalName: 'Sunrise Builders Pvt Ltd',
        status: 'ACTIVE',
        isSample: false,
        gstin: '24AAACS1234A1Z5',
        pan: 'AAACS1234A',
        createdAt: '2026-01-15T05:30:00.000Z',
      },
      settings: {
        currency: 'INR',
        timeZone: 'Asia/Kolkata',
        fiscalYearStartMonth: 4,
        reservationHoldMinutes: 1440,
        bookingRequiresApproval: false,
        requireMfa: false,
      },
      memberId: 'm1',
      roles: [role.name],
      permissions: [...role.permissions] as PermissionKey[],
      projectPermissions: {},
      impersonation: null,
    },
  };
}

export const sampleProjects = [
  { id: 'p1', name: 'Sunrise Heights' },
  { id: 'p2', name: 'Sunrise Business Park' },
  { id: 'p3', name: 'Lakeview Villas' },
];

export interface SampleUnit {
  id: string;
  unitNumber: string;
  project: string;
  tower: string;
  type: 'Flat' | 'Shop' | 'Office' | 'Villa';
  configuration: string;
  carpetArea: string;
  price: string;
  status: 'AVAILABLE' | 'ON_HOLD' | 'BOOKED' | 'SOLD' | 'BLOCKED';
}

const statuses: SampleUnit['status'][] = [
  'AVAILABLE',
  'AVAILABLE',
  'ON_HOLD',
  'BOOKED',
  'SOLD',
  'AVAILABLE',
  'BLOCKED',
];
const configs = ['1BHK', '2BHK', '2BHK', '3BHK', '3BHK', '4BHK'];

export const sampleUnits: SampleUnit[] = Array.from({ length: 64 }, (_, i) => {
  const tower = String.fromCharCode(65 + (i % 3));
  const floor = Math.floor(i / 6) + 1;
  const config = configs[i % configs.length]!;
  const carpet = 450 + (i % 6) * 175 + (i % 4) * 12;
  const price = (carpet * (6200 + (floor % 5) * 150)).toFixed(2);
  return {
    id: `u${i + 1}`,
    unitNumber: `${tower}-${floor}${String((i % 6) + 1).padStart(2, '0')}`,
    project: 'Sunrise Heights',
    tower: `Tower ${tower}`,
    type: 'Flat',
    configuration: config,
    carpetArea: String(carpet),
    price,
    status: statuses[i % statuses.length]!,
  };
});
