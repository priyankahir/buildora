import * as yup from 'yup';
import type { ProjectGrantDto } from './projects.js';
import type { PermissionKey } from './permissions.js';

/** URL slugs that could collide with app routes or look official. */
export const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  'app',
  'auth',
  'billing',
  'buildora',
  'dashboard',
  'docs',
  'help',
  'invite',
  'login',
  'logout',
  'new',
  'o',
  'platform',
  'register',
  'select-organization',
  'settings',
  'signup',
  'status',
  'support',
  'system',
  'www',
]);

const SLUG = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,48}[a-z0-9]$/;
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

const optionalUpper = (pattern: RegExp, label: string) =>
  yup
    .string()
    .trim()
    .transform((v: string | undefined) => (v ? v.toUpperCase() : undefined))
    .matches(pattern, { message: `${label} format is invalid`, excludeEmptyString: true })
    .optional();

const isValidTimeZone = (value: string | undefined) => {
  if (!value) return true;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

/** POST /organizations — shared by the onboarding form and the API. */
export const createOrganizationSchema = yup.object({
  name: yup.string().trim().min(2).max(200).required(),
  slug: yup
    .string()
    .trim()
    .lowercase()
    .min(3)
    .max(50)
    .matches(SLUG, 'Use lowercase letters, numbers and single hyphens')
    .test('not-reserved', 'This address is reserved', (v) => !v || !RESERVED_SLUGS.has(v))
    .required(),
  legalName: yup.string().trim().max(250).optional(),
  gstin: optionalUpper(GSTIN, 'GSTIN'),
  pan: optionalUpper(PAN, 'PAN'),
  currency: yup
    .string()
    .trim()
    .uppercase()
    .matches(/^[A-Z]{3}$/, 'Use a 3-letter currency code')
    .default('INR'),
  timeZone: yup
    .string()
    .trim()
    .test('time-zone', 'Unknown time zone', isValidTimeZone)
    .default('Asia/Kolkata'),
  fiscalYearStartMonth: yup.number().integer().min(1).max(12).default(4),
});

export type CreateOrganizationInput = yup.InferType<typeof createOrganizationSchema>;

/** PATCH /organization — profile fields only; slug changes are not allowed. */
export const updateOrganizationSchema = yup.object({
  name: yup.string().trim().min(2).max(200).optional(),
  legalName: yup.string().trim().max(250).nullable().optional(),
  gstin: optionalUpper(GSTIN, 'GSTIN').nullable(),
  pan: optionalUpper(PAN, 'PAN').nullable(),
});

export type UpdateOrganizationInput = yup.InferType<typeof updateOrganizationSchema>;

export type OrganizationStatus = 'ACTIVE' | 'SUSPENDED' | 'CLOSED';

export interface OrganizationDto {
  id: string;
  name: string;
  slug: string;
  legalName: string | null;
  status: OrganizationStatus;
  gstin: string | null;
  pan: string | null;
  createdAt: string;
}

export interface OrganizationSettingsDto {
  currency: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  reservationHoldMinutes: number;
  bookingRequiresApproval: boolean;
  /** Every member must use two-factor authentication to open this workspace. */
  requireMfa: boolean;
}

/** One row of GET /me/organizations (roles/permissions come from the context endpoint). */
export interface MyOrganizationDto {
  id: string;
  name: string;
  slug: string;
  status: OrganizationStatus;
  memberId: string;
}

/** GET /me/organizations/:id/context — what the UI needs to render a workspace. */
export interface OrganizationContextDto {
  organization: OrganizationDto;
  settings: OrganizationSettingsDto;
  memberId: string;
  roles: string[];
  /** Organization-wide permissions. */
  permissions: PermissionKey[];
  /** Extra permissions that apply only inside specific projects (project-scoped roles). */
  projectPermissions: Record<string, PermissionKey[]>;
}

export interface MemberDto {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'REMOVED';
  roles: string[];
  roleIds: string[];
  /** Roles granted only inside specific projects. */
  projectGrants: ProjectGrantDto[];
  joinedAt: string | null;
}

export interface RoleDto {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  systemKey: string | null;
  permissions: PermissionKey[];
  memberCount: number;
}
