import * as yup from 'yup';
import { areaString, moneyString, percentString, uuidString } from './validation.js';

// ─── Enumerations (mirrored by Postgres enums) ───────────────────────────────────

export const PROJECT_TYPES = [
  'RESIDENTIAL',
  'COMMERCIAL',
  'MIXED_USE',
  'PLOTTED',
  'VILLAS',
] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const PROJECT_STATUSES = [
  'PLANNING',
  'UNDER_CONSTRUCTION',
  'READY_TO_MOVE',
  'COMPLETED',
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** Tower / wing / block for flats; sector for plots; row for villas. */
export const BUILDING_KINDS = ['TOWER', 'WING', 'BLOCK', 'SECTOR', 'ROW'] as const;
export type BuildingKind = (typeof BUILDING_KINDS)[number];

export const UNIT_TYPES = [
  'APARTMENT',
  'PENTHOUSE',
  'SHOP',
  'OFFICE',
  'PLOT',
  'VILLA',
  'ROW_HOUSE',
  'OTHER',
] as const;
export type UnitType = (typeof UNIT_TYPES)[number];

export const AREA_UNITS = ['SQFT', 'SQM', 'SQYD'] as const;
export type AreaUnit = (typeof AREA_UNITS)[number];

export const FACINGS = [
  'NORTH',
  'SOUTH',
  'EAST',
  'WEST',
  'NORTH_EAST',
  'NORTH_WEST',
  'SOUTH_EAST',
  'SOUTH_WEST',
] as const;
export type Facing = (typeof FACINGS)[number];

/**
 * Unit availability. ON_HOLD, BOOKED and SOLD are set ONLY by the booking workflow
 * (Phase 6.3) in the same transaction as the booking; people can set the others.
 */
export const UNIT_STATUSES = [
  'AVAILABLE',
  'BLOCKED',
  'ON_HOLD',
  'BOOKED',
  'SOLD',
  'NOT_FOR_SALE',
] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];
export const MANUAL_UNIT_STATUSES = ['AVAILABLE', 'BLOCKED', 'NOT_FOR_SALE'] as const;
export type ManualUnitStatus = (typeof MANUAL_UNIT_STATUSES)[number];
export const BOOKING_CONTROLLED_STATUSES: readonly UnitStatus[] = ['ON_HOLD', 'BOOKED', 'SOLD'];

export const CHARGE_TYPES = [
  'FLOOR_RISE',
  'PLC',
  'PARKING',
  'CLUB_MEMBERSHIP',
  'MAINTENANCE_DEPOSIT',
  'LEGAL',
  'DEVELOPMENT',
  'OTHER',
] as const;
export type ChargeType = (typeof CHARGE_TYPES)[number];

export const LABELS = {
  projectType: {
    RESIDENTIAL: 'Residential',
    COMMERCIAL: 'Commercial',
    MIXED_USE: 'Mixed use',
    PLOTTED: 'Plotted development',
    VILLAS: 'Villas',
  } satisfies Record<ProjectType, string>,
  projectStatus: {
    PLANNING: 'Planning',
    UNDER_CONSTRUCTION: 'Under construction',
    READY_TO_MOVE: 'Ready to move',
    COMPLETED: 'Completed',
  } satisfies Record<ProjectStatus, string>,
  buildingKind: {
    TOWER: 'Tower',
    WING: 'Wing',
    BLOCK: 'Block',
    SECTOR: 'Sector (plots)',
    ROW: 'Row (villas)',
  } satisfies Record<BuildingKind, string>,
  unitType: {
    APARTMENT: 'Apartment',
    PENTHOUSE: 'Penthouse',
    SHOP: 'Shop',
    OFFICE: 'Office',
    PLOT: 'Plot',
    VILLA: 'Villa',
    ROW_HOUSE: 'Row house',
    OTHER: 'Other',
  } satisfies Record<UnitType, string>,
  areaUnit: { SQFT: 'sq ft', SQM: 'sq m', SQYD: 'sq yd' } satisfies Record<AreaUnit, string>,
  facing: {
    NORTH: 'North',
    SOUTH: 'South',
    EAST: 'East',
    WEST: 'West',
    NORTH_EAST: 'North-east',
    NORTH_WEST: 'North-west',
    SOUTH_EAST: 'South-east',
    SOUTH_WEST: 'South-west',
  } satisfies Record<Facing, string>,
  chargeType: {
    FLOOR_RISE: 'Floor rise',
    PLC: 'Preferential location (PLC)',
    PARKING: 'Parking',
    CLUB_MEMBERSHIP: 'Club membership',
    MAINTENANCE_DEPOSIT: 'Maintenance deposit',
    LEGAL: 'Legal charges',
    DEVELOPMENT: 'Development charges',
    OTHER: 'Other',
  } satisfies Record<ChargeType, string>,
} as const;

/** Floor name shown to people: B2, Ground, 1st, 2nd … */
export function floorLabel(level: number): string {
  if (level < 0) return `Basement ${-level}`;
  if (level === 0) return 'Ground';
  const mod100 = level % 100;
  const suffix =
    mod100 >= 11 && mod100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][level % 10] ?? 'th');
  return `${level}${suffix}`;
}

/** Default unit number for bulk creation: 101, 1204, G01, B1-02 (with optional prefix). */
export function generatedUnitNumber(level: number, seq: number, prefix = ''): string {
  const n = String(seq).padStart(2, '0');
  if (level < 0) return `${prefix}B${-level}-${n}`;
  if (level === 0) return `${prefix}G${n}`;
  return `${prefix}${level}${n}`;
}

// ─── Schemas ─────────────────────────────────────────────────────────────────────

export const optionalText = (max: number) =>
  yup
    .string()
    .trim()
    .max(max)
    .transform((v: string) => (v === '' ? null : v))
    .nullable()
    .default(null);

export const isoDate = () =>
  yup
    .string()
    .transform((v: string) => (v === '' ? null : v))
    .matches(/^\d{4}-\d{2}-\d{2}$/, {
      message: 'Use the format YYYY-MM-DD',
      excludeEmptyString: true,
    })
    // The pattern alone lets impossible dates through (2026-02-31, 2026-13-45), which
    // would either shift silently or crash when stored.
    .test('real-date', 'Enter a real calendar date', (v) => v == null || isRealDate(v))
    .nullable()
    .default(null);

/** True for an existing calendar day in YYYY-MM-DD form. */
export function isRealDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const version = yup.number().integer().min(1).required();

/** Short codes for projects and buildings: A-TOWER, SH-01 … */
const shortCode = () =>
  yup
    .string()
    .trim()
    .uppercase()
    .matches(/^[A-Z0-9][A-Z0-9-]{0,19}$/, 'Letters, digits and dashes, up to 20 characters')
    .required('Code is required');

export const projectInputSchema = yup.object({
  name: yup
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(200)
    .required('Name is required'),
  code: yup
    .string()
    .trim()
    .uppercase()
    .matches(/^[A-Z0-9][A-Z0-9-]{0,19}$/, 'Letters, digits and dashes, up to 20 characters')
    .required('Short code is required'),
  projectType: yup.string().oneOf(PROJECT_TYPES).required(),
  status: yup.string().oneOf(PROJECT_STATUSES).default('PLANNING'),
  addressLine: optionalText(300),
  city: optionalText(100),
  state: optionalText(100),
  pincode: yup
    .string()
    .trim()
    .transform((v: string) => (v === '' ? null : v))
    .matches(/^\d{6}$/, { message: 'PIN code has 6 digits', excludeEmptyString: true })
    .nullable()
    .default(null),
  reraNumber: optionalText(50),
  launchDate: isoDate(),
  expectedCompletionDate: isoDate(),
  description: optionalText(2000),
});
export type ProjectInput = yup.InferType<typeof projectInputSchema>;

export const projectUpdateSchema = projectInputSchema.shape({ version });
export type ProjectUpdateInput = yup.InferType<typeof projectUpdateSchema>;

export const buildingInputSchema = yup.object({
  name: yup.string().trim().min(1).max(100).required('Name is required'),
  code: shortCode(),
  kind: yup.string().oneOf(BUILDING_KINDS).required(),
  lowestLevel: yup.number().integer().min(-5).max(0).default(0),
  highestLevel: yup
    .number()
    .integer()
    .min(0)
    .max(150, 'At most 150 floors')
    .required('Number of floors is required'),
});
export type BuildingInput = yup.InferType<typeof buildingInputSchema>;

/** Rename, or add floors on top (floors are never removed: units may live on them). */
export const buildingUpdateSchema = yup.object({
  name: yup.string().trim().min(1).max(100).required(),
  code: shortCode(),
  highestLevel: yup.number().integer().min(0).max(150).required(),
});
export type BuildingUpdateInput = yup.InferType<typeof buildingUpdateSchema>;

const unitFields = {
  unitType: yup.string().oneOf(UNIT_TYPES).required('Type is required'),
  configuration: optionalText(30),
  carpetArea: areaString().nullable().default(null),
  builtUpArea: areaString().nullable().default(null),
  superBuiltUpArea: areaString().nullable().default(null),
  plotArea: areaString().nullable().default(null),
  areaUnit: yup.string().oneOf(AREA_UNITS).default('SQFT'),
  facing: yup.string().oneOf(FACINGS).nullable().default(null),
  notes: optionalText(1000),
};

function areasInOrder(v: {
  carpetArea?: string | null;
  builtUpArea?: string | null;
  superBuiltUpArea?: string | null;
}) {
  const nums = [v.carpetArea, v.builtUpArea, v.superBuiltUpArea]
    .filter((a): a is string => Boolean(a))
    .map(Number);
  return nums.every((n, i) => i === 0 || n >= (nums[i - 1] ?? 0));
}

const areaOrderTest = {
  name: 'area-order',
  message: 'Carpet ≤ built-up ≤ super built-up area',
  test: areasInOrder,
};

export const unitCreateSchema = yup
  .object({
    buildingId: uuidString().required(),
    floorId: uuidString().required('Floor is required'),
    unitNumber: yup.string().trim().min(1).max(30).required('Unit number is required'),
    ...unitFields,
    basePrice: moneyString().required('Base price is required'),
  })
  .test(areaOrderTest);
export type UnitCreateInput = yup.InferType<typeof unitCreateSchema>;

/** Details only. Price and status have their own endpoints and permissions. */
export const unitUpdateSchema = yup
  .object({
    unitNumber: yup.string().trim().min(1).max(30).required(),
    ...unitFields,
    version,
  })
  .test(areaOrderTest);
export type UnitUpdateInput = yup.InferType<typeof unitUpdateSchema>;

export const bulkUnitsSchema = yup
  .object({
    floorFrom: yup.number().integer().min(-5).max(150).required('From floor is required'),
    floorTo: yup.number().integer().min(-5).max(150).required('To floor is required'),
    unitsPerFloor: yup.number().integer().min(1).max(50).required('Units per floor is required'),
    prefix: yup
      .string()
      .trim()
      .max(10)
      .matches(/^[A-Za-z0-9-]*$/, 'Letters, digits and dashes only')
      .default(''),
    ...unitFields,
    basePrice: moneyString().required('Base price is required'),
  })
  .test('range', 'From floor must not be above To floor', (v) => v.floorFrom <= v.floorTo)
  .test(areaOrderTest);
export type BulkUnitsInput = yup.InferType<typeof bulkUnitsSchema>;

export const unitChargeSchema = yup.object({
  chargeType: yup.string().oneOf(CHARGE_TYPES).required(),
  label: yup.string().trim().min(1).max(100).required('Label is required'),
  amount: moneyString().required('Amount is required'),
  gstRate: percentString().default('0'),
});
export type UnitChargeInput = yup.InferType<typeof unitChargeSchema>;

export const unitPricingSchema = yup.object({
  basePrice: moneyString().required('Base price is required'),
  baseGstRate: percentString().default('0'),
  /** Internal minimum price; only visible with property.pricing.view. */
  floorPrice: moneyString().nullable().default(null),
  charges: yup.array(unitChargeSchema.required()).max(20).default([]).required(),
  version,
});
export type UnitPricingInput = yup.InferType<typeof unitPricingSchema>;

export const unitStatusSchema = yup.object({
  status: yup.string().oneOf(MANUAL_UNIT_STATUSES).required(),
  reason: optionalText(300),
  version,
});
export type UnitStatusInput = yup.InferType<typeof unitStatusSchema>;

export const csv = <T extends string>(values: readonly T[]) =>
  yup
    .array(yup.string().oneOf(values).required())
    .transform((value: unknown, original: unknown) =>
      typeof original === 'string' ? original.split(',').filter(Boolean) : value,
    )
    .optional();

export const unitListQuerySchema = yup.object({
  projectId: uuidString().required('projectId is required'),
  buildingId: uuidString().optional(),
  status: csv(UNIT_STATUSES),
  unitType: csv(UNIT_TYPES),
  q: yup.string().trim().max(30).optional(),
  pageSize: yup.number().integer().min(1).max(100).default(50),
  cursor: uuidString().optional(),
});
export type UnitListQuery = yup.InferType<typeof unitListQuerySchema>;

export const projectListQuerySchema = yup.object({
  q: yup.string().trim().max(100).optional(),
  status: yup.string().oneOf(PROJECT_STATUSES).optional(),
  includeArchived: yup.boolean().default(false),
  pageSize: yup.number().integer().min(1).max(100).default(50),
  cursor: uuidString().optional(),
});
export type ProjectListQuery = yup.InferType<typeof projectListQuerySchema>;

export const setProjectRolesSchema = yup.object({
  projectId: uuidString().required(),
  /** Empty = remove all access to this project. */
  roleIds: yup.array(uuidString().required()).max(10).default([]).required(),
});

// ─── DTOs ────────────────────────────────────────────────────────────────────────

export type UnitStatusCounts = Record<UnitStatus, number>;

export interface ProjectDto {
  id: string;
  code: string;
  name: string;
  projectType: ProjectType;
  status: ProjectStatus;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  reraNumber: string | null;
  launchDate: string | null;
  expectedCompletionDate: string | null;
  description: string | null;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  unitCounts: UnitStatusCounts;
  buildingCount: number;
}

export interface FloorDto {
  id: string;
  level: number;
  name: string;
}

export interface BuildingDto {
  id: string;
  projectId: string;
  name: string;
  code: string;
  kind: BuildingKind;
  floors: FloorDto[];
  unitCount: number;
}

export interface UnitChargeDto {
  id: string;
  chargeType: ChargeType;
  label: string;
  amount: string;
  gstRate: string;
}

export interface UnitDto {
  id: string;
  projectId: string;
  buildingId: string;
  buildingName: string;
  floorId: string;
  floorLevel: number;
  unitNumber: string;
  unitType: UnitType;
  configuration: string | null;
  carpetArea: string | null;
  builtUpArea: string | null;
  superBuiltUpArea: string | null;
  plotArea: string | null;
  areaUnit: AreaUnit;
  facing: Facing | null;
  basePrice: string;
  baseGstRate: string;
  charges: UnitChargeDto[];
  /** Base price + all charges, before tax. */
  listPrice: string;
  /** Internal minimum price; null unless you hold property.pricing.view. */
  floorPrice: string | null;
  status: UnitStatus;
  statusReason: string | null;
  notes: string | null;
  version: number;
  updatedAt: string;
}

/** Compact unit for the floor-by-floor availability chart. */
export interface InventoryCellDto {
  id: string;
  unitNumber: string;
  floorId: string;
  status: UnitStatus;
  unitType: UnitType;
  configuration: string | null;
  listPrice: string;
}

export interface ProjectGrantDto {
  projectId: string;
  projectName: string;
  roleIds: string[];
  roles: string[];
}
