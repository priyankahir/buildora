import type { OrganizationDto, OrganizationSettingsDto } from '@buildora/shared';

interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  legalName: string | null;
  status: OrganizationDto['status'];
  isSample: boolean;
  gstin: string | null;
  pan: string | null;
  createdAt: Date;
}

interface SettingsRow {
  currency: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  reservationHoldMinutes: number;
  bookingRequiresApproval: boolean;
  requireMfa: boolean;
}

/** Explicit field mapping: database rows are never returned to clients as-is. */
export function toOrganizationDto(row: OrganizationRow): OrganizationDto {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    legalName: row.legalName,
    status: row.status,
    isSample: row.isSample,
    gstin: row.gstin,
    pan: row.pan,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toSettingsDto(row: SettingsRow): OrganizationSettingsDto {
  return {
    currency: row.currency,
    timeZone: row.timeZone,
    fiscalYearStartMonth: row.fiscalYearStartMonth,
    reservationHoldMinutes: row.reservationHoldMinutes,
    bookingRequiresApproval: row.bookingRequiresApproval,
    requireMfa: row.requireMfa,
  };
}

export const organizationSelect = {
  id: true,
  name: true,
  slug: true,
  legalName: true,
  status: true,
  isSample: true,
  gstin: true,
  pan: true,
  createdAt: true,
} as const;

export const settingsSelect = {
  currency: true,
  timeZone: true,
  fiscalYearStartMonth: true,
  reservationHoldMinutes: true,
  bookingRequiresApproval: true,
  requireMfa: true,
} as const;
