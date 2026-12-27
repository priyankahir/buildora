import {
  BOOKING_CONTROLLED_STATUSES,
  ErrorCode,
  LABELS,
  floorLabel,
  generatedUnitNumber,
  type BuildingDto,
  type BuildingInput,
  type BuildingUpdateInput,
  type BulkUnitsInput,
  type CursorPageMeta,
  type InventoryCellDto,
  type UnitCreateInput,
  type UnitDto,
  type UnitListQuery,
  type UnitPricingInput,
  type UnitStatusInput,
  type UnitUpdateInput,
} from '@buildora/shared';
import { isUniqueViolation } from '../../database/errors.js';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { diffFields, writeAudit, type AuditFields } from '../audit/audit.writer.js';
import { assertProjectPermission, hasProjectPermission } from '../authz/project-access.js';
import { assertNotArchived, versionConflict } from '../projects/projects.service.js';
import { expireDueHolds } from '../bookings/booking-common.js';

/** Most units created in one bulk request. */
export const MAX_BULK_UNITS = 2000;
/** Most units returned by the availability chart of one building. */
const MAX_INVENTORY_CELLS = 5000;

const dec = (v: string | null | undefined) => (v ? new Prisma.Decimal(v) : null);
const money = (d: Prisma.Decimal) => d.toFixed(2);
const area = (d: Prisma.Decimal | null) => (d ? d.toFixed(3) : null);

const unitSelect = {
  id: true,
  projectId: true,
  buildingId: true,
  floorId: true,
  unitNumber: true,
  unitType: true,
  configuration: true,
  carpetArea: true,
  builtUpArea: true,
  superBuiltUpArea: true,
  plotArea: true,
  areaUnit: true,
  facing: true,
  basePrice: true,
  baseGstRate: true,
  floorPrice: true,
  status: true,
  statusReason: true,
  notes: true,
  version: true,
  updatedAt: true,
  building: { select: { name: true } },
  floor: { select: { level: true } },
  charges: {
    select: { id: true, chargeType: true, label: true, amount: true, gstRate: true },
    orderBy: { sortOrder: 'asc' as const },
  },
} as const;

type UnitRow = Prisma.PropertyUnitGetPayload<{ select: typeof unitSelect }>;

function listPrice(row: { basePrice: Prisma.Decimal; charges: { amount: Prisma.Decimal }[] }) {
  return row.charges.reduce((sum, c) => sum.plus(c.amount), row.basePrice);
}

function toUnitDto(row: UnitRow, ctx: TenantContext): UnitDto {
  const internal = hasProjectPermission(ctx, row.projectId, 'property.pricing.view');
  return {
    id: row.id,
    projectId: row.projectId,
    buildingId: row.buildingId,
    buildingName: row.building.name,
    floorId: row.floorId,
    floorLevel: row.floor.level,
    unitNumber: row.unitNumber,
    unitType: row.unitType,
    configuration: row.configuration,
    carpetArea: area(row.carpetArea),
    builtUpArea: area(row.builtUpArea),
    superBuiltUpArea: area(row.superBuiltUpArea),
    plotArea: area(row.plotArea),
    areaUnit: row.areaUnit,
    facing: row.facing,
    basePrice: money(row.basePrice),
    baseGstRate: row.baseGstRate.toFixed(2),
    charges: row.charges.map((c) => ({
      id: c.id,
      chargeType: c.chargeType,
      label: c.label,
      amount: money(c.amount),
      gstRate: c.gstRate.toFixed(2),
    })),
    listPrice: money(listPrice(row)),
    // Internal minimum price: only for roles with property.pricing.view (decision 4.1).
    floorPrice: internal && row.floorPrice ? money(row.floorPrice) : null,
    status: row.status,
    statusReason: row.statusReason,
    notes: row.notes,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

const unitDetailFields = (r: {
  unitNumber: string;
  unitType: string;
  configuration: string | null;
  carpetArea: Prisma.Decimal | null;
  builtUpArea: Prisma.Decimal | null;
  superBuiltUpArea: Prisma.Decimal | null;
  plotArea: Prisma.Decimal | null;
  areaUnit: string;
  facing: string | null;
}): AuditFields => ({
  unitNumber: r.unitNumber,
  unitType: r.unitType,
  configuration: r.configuration,
  carpetArea: area(r.carpetArea),
  builtUpArea: area(r.builtUpArea),
  superBuiltUpArea: area(r.superBuiltUpArea),
  plotArea: area(r.plotArea),
  areaUnit: r.areaUnit,
  facing: r.facing,
});

function detailData(input: Omit<UnitUpdateInput, 'version' | 'unitNumber'>) {
  return {
    unitType: input.unitType,
    configuration: input.configuration ?? null,
    carpetArea: dec(input.carpetArea),
    builtUpArea: dec(input.builtUpArea),
    superBuiltUpArea: dec(input.superBuiltUpArea),
    plotArea: dec(input.plotArea),
    areaUnit: input.areaUnit,
    facing: input.facing ?? null,
    notes: input.notes ?? null,
  };
}

function assertNotReserved(row: { status: string }, action: string): void {
  if ((BOOKING_CONTROLLED_STATUSES as readonly string[]).includes(row.status)) {
    throw new AppError(
      ErrorCode.INVALID_STATE,
      `This unit is ${row.status === 'ON_HOLD' ? 'on hold' : row.status.toLowerCase()}; its ${action} can only change through the booking.`,
    );
  }
}

function numberTaken(err: unknown, field = 'unitNumber'): never {
  if (isUniqueViolation(err, 'unit_number') || isUniqueViolation(err, 'unitNumber')) {
    throw new AppError(ErrorCode.CONFLICT, 'This building already has a unit with that number.', {
      details: [{ field, message: 'Already used in this building' }],
    });
  }
  if (isUniqueViolation(err, 'code')) {
    throw new AppError(ErrorCode.CONFLICT, 'This project already has a building with that code.', {
      details: [{ field: 'code', message: 'Already used in this project' }],
    });
  }
  throw err;
}

/** The project of a record, loaded from the database (never from client input). */
async function loadProjectState(tx: TenantTx, ctx: TenantContext, projectId: string) {
  const project = await tx.project.findFirst({
    where: { id: projectId, organizationId: ctx.organizationId },
    select: { id: true, name: true, archivedAt: true },
  });
  if (!project) throw new NotFoundError('Project not found.');
  return project;
}

async function loadBuilding(tx: TenantTx, ctx: TenantContext, buildingId: string) {
  const building = await tx.building.findFirst({
    where: { id: buildingId, organizationId: ctx.organizationId },
    select: {
      id: true,
      projectId: true,
      name: true,
      code: true,
      kind: true,
      project: { select: { archivedAt: true } },
      floors: { select: { id: true, level: true }, orderBy: { level: 'asc' } },
    },
  });
  // Not in this organization, or a project the member cannot see: identical 404.
  if (!building || !hasProjectPermission(ctx, building.projectId, 'property.view')) {
    throw new NotFoundError('Building not found.');
  }
  return building;
}

async function loadUnit(tx: TenantTx, ctx: TenantContext, unitId: string) {
  const unit = await tx.propertyUnit.findFirst({
    where: { id: unitId, organizationId: ctx.organizationId },
    select: {
      ...unitSelect,
      building: { select: { name: true, project: { select: { archivedAt: true } } } },
    },
  });
  if (!unit || !hasProjectPermission(ctx, unit.projectId, 'property.view')) {
    throw new NotFoundError('Unit not found.');
  }
  return unit;
}

/**
 * Load a unit for a change, holding its row lock until the transaction ends. Without
 * the lock, the state checks (reserved? archived?) could pass on a stale read while a
 * concurrent transaction (e.g. a booking putting the unit ON_HOLD) commits, and the
 * change would then apply to a unit that is no longer editable.
 */
async function loadUnitForUpdate(tx: TenantTx, ctx: TenantContext, unitId: string) {
  await tx.$queryRaw`SELECT id FROM property_units
                     WHERE id = ${unitId}::uuid AND organization_id = ${ctx.organizationId}::uuid
                     FOR UPDATE`;
  return loadUnit(tx, ctx, unitId);
}

async function reloadUnit(tx: TenantTx, ctx: TenantContext, unitId: string): Promise<UnitDto> {
  const row = await tx.propertyUnit.findFirstOrThrow({ where: { id: unitId }, select: unitSelect });
  return toUnitDto(row, ctx);
}

function floorLevels(lowest: number, highest: number): number[] {
  return Array.from({ length: highest - lowest + 1 }, (_, i) => lowest + i);
}

export function createInventoryService(prisma: PrismaClient) {
  return {
    // ─── Buildings ────────────────────────────────────────────────────────────

    async listBuildings(ctx: TenantContext, projectId: string): Promise<BuildingDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        const project = await loadProjectState(tx, ctx, projectId);
        assertProjectPermission(ctx, project.id, 'property.view', 'Project not found.');
        await expireDueHolds(tx, ctx.organizationId, { projectIds: [project.id] });
        const rows = await tx.building.findMany({
          where: { organizationId: ctx.organizationId, projectId: project.id },
          select: {
            id: true,
            projectId: true,
            name: true,
            code: true,
            kind: true,
            floors: { select: { id: true, level: true }, orderBy: { level: 'asc' } },
            _count: { select: { units: true } },
          },
          orderBy: { code: 'asc' },
          take: 500,
        });
        return rows.map((b) => ({
          id: b.id,
          projectId: b.projectId,
          name: b.name,
          code: b.code,
          kind: b.kind,
          floors: b.floors.map((f) => ({ id: f.id, level: f.level, name: floorLabel(f.level) })),
          unitCount: b._count.units,
        }));
      });
    },

    /** A building with all its floors (ground and basements included). */
    async createBuilding(
      ctx: TenantContext,
      projectId: string,
      input: BuildingInput,
    ): Promise<BuildingDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const project = await loadProjectState(tx, ctx, projectId);
          assertProjectPermission(ctx, project.id, 'property.create', 'Project not found.');
          assertNotArchived(project);
          const id = uuidv7();
          await tx.building.create({
            data: {
              id,
              organizationId: ctx.organizationId,
              projectId: project.id,
              name: input.name,
              code: input.code,
              kind: input.kind,
            },
            select: { id: true },
          });
          const levels = floorLevels(input.lowestLevel, input.highestLevel);
          await tx.floor.createMany({
            data: levels.map((level) => ({
              organizationId: ctx.organizationId,
              projectId: project.id,
              buildingId: id,
              level,
            })),
          });
          await writeAudit(tx, ctx, {
            action: 'building.created',
            entityType: 'building',
            entityId: id,
            entityLabel: `${input.name} (${project.name})`,
            after: {
              name: input.name,
              code: input.code,
              kind: LABELS.buildingKind[input.kind],
              floors: `${floorLabel(input.lowestLevel)} to ${floorLabel(input.highestLevel)}`,
            },
          });
          const floors = await tx.floor.findMany({
            where: { buildingId: id },
            select: { id: true, level: true },
            orderBy: { level: 'asc' },
          });
          return {
            id,
            projectId: project.id,
            name: input.name,
            code: input.code,
            kind: input.kind,
            floors: floors.map((f) => ({ ...f, name: floorLabel(f.level) })),
            unitCount: 0,
          };
        });
      } catch (err) {
        return numberTaken(err);
      }
    },

    /** Rename, or add floors on top. Floors are never removed (units may live on them). */
    async updateBuilding(ctx: TenantContext, buildingId: string, input: BuildingUpdateInput) {
      try {
        await withTenant(prisma, ctx, async (tx) => {
          const building = await loadBuilding(tx, ctx, buildingId);
          await expireDueHolds(tx, ctx.organizationId, { projectIds: [building.projectId] });
          assertProjectPermission(ctx, building.projectId, 'property.edit');
          assertNotArchived(building.project);
          const top = building.floors.at(-1)?.level ?? 0;
          if (input.highestLevel < top) {
            throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
              details: [{ field: 'highestLevel', message: 'Floors can be added, not removed' }],
            });
          }
          await tx.building.update({
            where: { id: building.id },
            data: { name: input.name, code: input.code },
            select: { id: true },
          });
          if (input.highestLevel > top) {
            await tx.floor.createMany({
              data: floorLevels(top + 1, input.highestLevel).map((level) => ({
                organizationId: ctx.organizationId,
                projectId: building.projectId,
                buildingId: building.id,
                level,
              })),
            });
          }
          const changes = diffFields(
            { name: building.name, code: building.code, topFloor: floorLabel(top) },
            { name: input.name, code: input.code, topFloor: floorLabel(input.highestLevel) },
          );
          if (changes) {
            await writeAudit(tx, ctx, {
              action: 'building.updated',
              entityType: 'building',
              entityId: building.id,
              entityLabel: input.name,
              ...changes,
            });
          }
        });
      } catch (err) {
        numberTaken(err);
      }
    },

    /** Only empty buildings can be deleted (their floors go with them). */
    async deleteBuilding(ctx: TenantContext, buildingId: string): Promise<void> {
      await withTenant(prisma, ctx, async (tx) => {
        const building = await loadBuilding(tx, ctx, buildingId);
        assertProjectPermission(ctx, building.projectId, 'property.delete');
        assertNotArchived(building.project);
        const units = await tx.propertyUnit.count({
          where: { organizationId: ctx.organizationId, buildingId: building.id },
        });
        if (units > 0) {
          throw new AppError(
            ErrorCode.CONFLICT,
            `This building still has ${units} unit(s). Delete them first.`,
          );
        }
        await tx.building.delete({ where: { id: building.id }, select: { id: true } });
        await writeAudit(tx, ctx, {
          action: 'building.deleted',
          entityType: 'building',
          entityId: building.id,
          entityLabel: building.name,
          before: { name: building.name, code: building.code },
        });
      });
    },

    /** Every unit of a building, compact, for the floor-by-floor availability chart. */
    async buildingInventory(ctx: TenantContext, buildingId: string): Promise<InventoryCellDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        const building = await loadBuilding(tx, ctx, buildingId);
        const rows = await tx.propertyUnit.findMany({
          where: { organizationId: ctx.organizationId, buildingId: building.id },
          select: {
            id: true,
            unitNumber: true,
            floorId: true,
            status: true,
            unitType: true,
            configuration: true,
            basePrice: true,
            charges: { select: { amount: true } },
          },
          orderBy: { unitNumber: 'asc' },
          take: MAX_INVENTORY_CELLS,
        });
        return rows.map((r) => ({
          id: r.id,
          unitNumber: r.unitNumber,
          floorId: r.floorId,
          status: r.status,
          unitType: r.unitType,
          configuration: r.configuration,
          listPrice: money(listPrice(r)),
        }));
      });
    },

    // ─── Units ────────────────────────────────────────────────────────────────

    async listUnits(
      ctx: TenantContext,
      query: UnitListQuery,
    ): Promise<{ items: UnitDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const project = await loadProjectState(tx, ctx, query.projectId);
        assertProjectPermission(ctx, project.id, 'property.view', 'Project not found.');
        const rows = await tx.propertyUnit.findMany({
          where: {
            organizationId: ctx.organizationId,
            projectId: project.id,
            ...(query.buildingId ? { buildingId: query.buildingId } : {}),
            ...(query.status?.length ? { status: { in: query.status } } : {}),
            ...(query.unitType?.length ? { unitType: { in: query.unitType } } : {}),
            ...(query.q ? { unitNumber: { contains: query.q, mode: 'insensitive' as const } } : {}),
          },
          select: unitSelect,
          take: query.pageSize + 1,
          ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
          orderBy: { id: 'asc' },
        });
        const page = toCursorPage(rows, query);
        return { meta: page.meta, items: page.items.map((r) => toUnitDto(r, ctx)) };
      });
    },

    async getUnit(ctx: TenantContext, unitId: string): Promise<UnitDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const unit = await loadUnit(tx, ctx, unitId);
        // A hold that ran out is released before the unit is shown.
        if (await expireDueHolds(tx, ctx.organizationId, { unitIds: [unit.id] })) {
          return toUnitDto(await loadUnit(tx, ctx, unitId), ctx);
        }
        return toUnitDto(unit, ctx);
      });
    },

    async createUnit(ctx: TenantContext, input: UnitCreateInput): Promise<UnitDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const building = await loadBuilding(tx, ctx, input.buildingId);
          assertProjectPermission(ctx, building.projectId, 'property.create');
          assertNotArchived(building.project);
          const floor = building.floors.find((f) => f.id === input.floorId);
          if (!floor) {
            throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
              details: [
                { field: 'floorId', message: 'This floor is not in the selected building' },
              ],
            });
          }
          const id = uuidv7();
          const { notes, ...details } = detailData(input);
          await tx.propertyUnit.create({
            data: {
              id,
              organizationId: ctx.organizationId,
              projectId: building.projectId,
              buildingId: building.id,
              floorId: floor.id,
              unitNumber: input.unitNumber,
              ...details,
              notes,
              basePrice: new Prisma.Decimal(input.basePrice),
            },
            select: { id: true },
          });
          await writeAudit(tx, ctx, {
            action: 'unit.created',
            entityType: 'unit',
            entityId: id,
            entityLabel: `${building.name} · ${input.unitNumber}`,
            after: {
              unitNumber: input.unitNumber,
              unitType: input.unitType,
              basePrice: input.basePrice,
            },
          });
          return reloadUnit(tx, ctx, id);
        });
      } catch (err) {
        return numberTaken(err);
      }
    },

    /**
     * Create many units at once: `unitsPerFloor` units on every floor from
     * `floorFrom` to `floorTo`, numbered 101, 102 … (G01 on the ground floor).
     * All or nothing: any clash with an existing number refuses the whole request.
     */
    async bulkCreateUnits(
      ctx: TenantContext,
      buildingId: string,
      input: BulkUnitsInput,
    ): Promise<{ created: number }> {
      return withTenant(
        prisma,
        ctx,
        async (tx) => {
          const building = await loadBuilding(tx, ctx, buildingId);
          assertProjectPermission(ctx, building.projectId, 'property.create');
          assertNotArchived(building.project);
          const floors = building.floors.filter(
            (f) => f.level >= input.floorFrom && f.level <= input.floorTo,
          );
          const expectedFloors = input.floorTo - input.floorFrom + 1;
          if (floors.length !== expectedFloors) {
            throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
              details: [
                { field: 'floorTo', message: 'Some of these floors do not exist in this building' },
              ],
            });
          }
          const total = floors.length * input.unitsPerFloor;
          if (total > MAX_BULK_UNITS) {
            throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
              details: [
                {
                  field: 'unitsPerFloor',
                  message: `At most ${MAX_BULK_UNITS} units in one go (this would create ${total})`,
                },
              ],
            });
          }
          const planned = floors.flatMap((f) =>
            Array.from({ length: input.unitsPerFloor }, (_, i) => ({
              floorId: f.id,
              unitNumber: generatedUnitNumber(f.level, i + 1, input.prefix),
            })),
          );
          const clashes = await tx.propertyUnit.findMany({
            where: {
              organizationId: ctx.organizationId,
              buildingId: building.id,
              unitNumber: { in: planned.map((p) => p.unitNumber) },
            },
            select: { unitNumber: true },
            take: 10,
          });
          if (clashes.length > 0) {
            throw new AppError(
              ErrorCode.CONFLICT,
              `These unit numbers already exist: ${clashes.map((c) => c.unitNumber).join(', ')}.`,
            );
          }
          const { notes, ...details } = detailData(input);
          const basePrice = new Prisma.Decimal(input.basePrice);
          await tx.propertyUnit.createMany({
            data: planned.map((p) => ({
              organizationId: ctx.organizationId,
              projectId: building.projectId,
              buildingId: building.id,
              floorId: p.floorId,
              unitNumber: p.unitNumber,
              ...details,
              notes,
              basePrice,
            })),
          });
          await writeAudit(tx, ctx, {
            action: 'units.bulk_created',
            entityType: 'building',
            entityId: building.id,
            entityLabel: building.name,
            after: {
              units: total,
              floors: `${floorLabel(input.floorFrom)} to ${floorLabel(input.floorTo)}`,
              unitType: input.unitType,
              basePrice: input.basePrice,
            },
          });
          return { created: total };
        },
        { timeout: 30_000 },
      );
    },

    /** Details only (not price or status). Reserved units cannot change. */
    async updateUnit(ctx: TenantContext, unitId: string, input: UnitUpdateInput): Promise<UnitDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const before = await loadUnitForUpdate(tx, ctx, unitId);
          assertProjectPermission(ctx, before.projectId, 'property.edit');
          assertNotArchived(before.building.project);
          assertNotReserved(before, 'details');
          const updated = await tx.propertyUnit.updateMany({
            where: { id: before.id, organizationId: ctx.organizationId, version: input.version },
            data: { unitNumber: input.unitNumber, ...detailData(input), version: { increment: 1 } },
          });
          if (updated.count === 0) throw versionConflict();
          const after = await tx.propertyUnit.findFirstOrThrow({
            where: { id: before.id },
            select: unitSelect,
          });
          const changes = diffFields(unitDetailFields(before), unitDetailFields(after));
          if (changes) {
            await writeAudit(tx, ctx, {
              action: 'unit.updated',
              entityType: 'unit',
              entityId: after.id,
              entityLabel: `${after.building.name} · ${after.unitNumber}`,
              ...changes,
            });
          }
          return toUnitDto(after, ctx);
        });
      } catch (err) {
        return numberTaken(err);
      }
    },

    /** Base price, GST rate, internal floor price and extra charges (replaced as a set). */
    async setPricing(
      ctx: TenantContext,
      unitId: string,
      input: UnitPricingInput,
    ): Promise<UnitDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const before = await loadUnitForUpdate(tx, ctx, unitId);
        assertProjectPermission(ctx, before.projectId, 'property.pricing.edit');
        assertNotArchived(before.building.project);
        assertNotReserved(before, 'price');
        const updated = await tx.propertyUnit.updateMany({
          where: { id: before.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            basePrice: new Prisma.Decimal(input.basePrice),
            baseGstRate: new Prisma.Decimal(input.baseGstRate),
            // Someone who cannot SEE the internal floor price must not wipe it by omission.
            floorPrice: hasProjectPermission(ctx, before.projectId, 'property.pricing.view')
              ? dec(input.floorPrice)
              : before.floorPrice,
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        await tx.unitCharge.deleteMany({
          where: { organizationId: ctx.organizationId, unitId: before.id },
        });
        if (input.charges.length > 0) {
          await tx.unitCharge.createMany({
            data: input.charges.map((c, i) => ({
              organizationId: ctx.organizationId,
              unitId: before.id,
              chargeType: c.chargeType,
              label: c.label,
              amount: new Prisma.Decimal(c.amount),
              gstRate: new Prisma.Decimal(c.gstRate),
              sortOrder: i,
            })),
          });
        }
        const after = await tx.propertyUnit.findFirstOrThrow({
          where: { id: before.id },
          select: unitSelect,
        });
        // The internal floor price is never written to the audit log (audit viewers may
        // lack property.pricing.view); only the fact that it changed is recorded.
        const floorPriceChanged =
          (before.floorPrice?.toFixed(2) ?? null) !== (after.floorPrice?.toFixed(2) ?? null);
        const summary = (r: UnitRow, side: 'before' | 'after'): AuditFields => ({
          basePrice: money(r.basePrice),
          listPrice: money(listPrice(r)),
          floorPrice: floorPriceChanged
            ? side === 'before'
              ? '(previous value)'
              : 'changed'
            : null,
          charges: r.charges.map((c) => `${c.label}: ${money(c.amount)}`),
        });
        const changes = diffFields(summary(before, 'before'), summary(after, 'after'));
        if (changes) {
          await writeAudit(tx, ctx, {
            action: 'unit.pricing_changed',
            entityType: 'unit',
            entityId: after.id,
            entityLabel: `${after.building.name} · ${after.unitNumber}`,
            ...changes,
          });
        }
        return toUnitDto(after, ctx);
      });
    },

    /**
     * Manual availability: AVAILABLE, BLOCKED (management hold, needs property.block)
     * or NOT_FOR_SALE. Units on hold, booked or sold change only through bookings.
     */
    async setStatus(ctx: TenantContext, unitId: string, input: UnitStatusInput): Promise<UnitDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const before = await loadUnitForUpdate(tx, ctx, unitId);
        const needed =
          input.status === 'BLOCKED' || before.status === 'BLOCKED'
            ? 'property.block'
            : 'property.edit';
        assertProjectPermission(ctx, before.projectId, needed);
        assertNotArchived(before.building.project);
        assertNotReserved(before, 'availability');
        const updated = await tx.propertyUnit.updateMany({
          where: { id: before.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            status: input.status,
            statusReason: input.status === 'AVAILABLE' ? null : (input.reason ?? null),
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        if (before.status !== input.status) {
          await writeAudit(tx, ctx, {
            action: 'unit.status_changed',
            entityType: 'unit',
            entityId: before.id,
            entityLabel: `${before.building.name} · ${before.unitNumber}`,
            before: { status: before.status },
            after: { status: input.status, reason: input.reason ?? null },
          });
        }
        return reloadUnit(tx, ctx, before.id);
      });
    },

    /** Delete a never-booked unit (bookings reference units with ON DELETE RESTRICT). */
    async deleteUnit(ctx: TenantContext, unitId: string): Promise<void> {
      await withTenant(prisma, ctx, async (tx) => {
        const unit = await loadUnitForUpdate(tx, ctx, unitId);
        assertProjectPermission(ctx, unit.projectId, 'property.delete');
        assertNotArchived(unit.building.project);
        assertNotReserved(unit, 'record');
        const history = await tx.booking.count({
          where: { organizationId: ctx.organizationId, unitId: unit.id },
        });
        if (history > 0) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'This unit has booking history and cannot be deleted. Mark it as not for sale instead.',
          );
        }
        await tx.propertyUnit.delete({ where: { id: unit.id }, select: { id: true } });
        await writeAudit(tx, ctx, {
          action: 'unit.deleted',
          entityType: 'unit',
          entityId: unit.id,
          entityLabel: `${unit.building.name} · ${unit.unitNumber}`,
          before: {
            ...unitDetailFields(unit),
            basePrice: money(unit.basePrice),
            status: unit.status,
          },
        });
      });
    },
  };
}

export type InventoryService = ReturnType<typeof createInventoryService>;
