import {
  bookingConfirmSchema,
  bookingHoldSchema,
  buildingInputSchema,
  bulkUnitsSchema,
  customerInputSchema,
  followUpInputSchema,
  invoiceCreateSchema,
  invoiceIssueSchema,
  leadInputSchema,
  paymentPlanInputSchema,
  paymentRecordSchema,
  projectInputSchema,
  inventoryItemInputSchema,
  stockAdjustmentSchema,
  vendorBankAccountInputSchema,
  warehouseInputSchema,
  vendorInputSchema,
  type BookingDto,
  type InventoryItemDto,
  type CustomerDto,
} from '@buildora/shared';
import type { AnyObjectSchema, InferType } from 'yup';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant } from '../../database/tenant.js';
import { uuidv7 } from '../../shared/ids.js';
import type { SecretBox } from '../../shared/secret-box.js';
import type { TenantContext } from '../../types/context.js';
import { createBookingsService } from '../bookings/bookings.service.js';
import { createPaymentPlansService } from '../bookings/payment-plans.service.js';
import { createFollowUpsService } from '../crm/follow-ups.service.js';
import { createLeadSourcesService } from '../crm/lead-sources.service.js';
import { createLeadsService } from '../crm/leads.service.js';
import { createCustomersService } from '../customers/customers.service.js';
import { localDay } from '../dashboard/dashboard.service.js';
import { createInvoicesService } from '../finance/invoices.service.js';
import { createStockService } from '../stock/stock.service.js';
import { createVendorsService } from '../vendors/vendors.service.js';
import { createPaymentsService } from '../finance/payments.service.js';
import { createInventoryService } from '../inventory/inventory.service.js';
import { createProjectsService } from '../projects/projects.service.js';

/**
 * Fills a freshly created sample organization with a realistic, fictional project:
 * two towers (64 flats), customers, leads with follow-ups, ten sales spread over the
 * last six months, two live holds, demands and payments — some paid, some part paid,
 * some overdue — so every dashboard figure and screen has something to show.
 *
 * Everything goes through the SAME services (and Yup schemas) as the API, acting as the
 * organization's owner, so the data obeys every business rule (unit status, numbering,
 * ledger postings, audit). The only direct writes back-date the sales and leads into the
 * past six months (a real sale cannot be confirmed in the past); payments and demands
 * use the services' own past-date support.
 *
 * Names, phone numbers and e-mail addresses are invented; e-mails use example.com
 * (reserved, never delivered).
 */

const TZ = 'Asia/Kolkata';

/** Validate like the API does (defaults applied, unknown keys dropped). */
const input = <S extends AnyObjectSchema>(schema: S, value: object): InferType<S> =>
  schema.validateSync(value, { stripUnknown: true, abortEarly: false });

const addDays = (day: string, days: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const minDay = (a: string, b: string) => (a < b ? a : b);
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** A day `monthsAgo` months back, on the given day of the month (never after today). */
function dayInMonth(today: string, monthsAgo: number, dayOfMonth: number): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1 - monthsAgo, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(dayOfMonth, last));
  return minDay(first.toISOString().slice(0, 10), today);
}

const CUSTOMERS = [
  ['Aarav Mehta', 'Software engineer', 'Ahmedabad'],
  ['Diya Shah', 'Doctor', 'Ahmedabad'],
  ['Kabir Patel', 'Business owner', 'Gandhinagar'],
  ['Meera Iyer', 'Chartered accountant', 'Ahmedabad'],
  ['Rohan Desai', 'Bank manager', 'Vadodara'],
  ['Ananya Joshi', 'Architect', 'Ahmedabad'],
  ['Vihaan Trivedi', 'Professor', 'Ahmedabad'],
  ['Isha Kapoor', 'Marketing lead', 'Surat'],
  ['Arjun Nair', 'Pilot', 'Ahmedabad'],
  ['Saanvi Rao', 'Lawyer', 'Gandhinagar'],
  ['Nikhil Bhatt', 'Pharmacist', 'Ahmedabad'],
  ['Tara Menon', 'Data analyst', 'Ahmedabad'],
] as const;

const LEADS = [
  ['Pranav Sheth', 'Website', '2BHK'],
  ['Riya Parikh', 'Walk-in', '3BHK'],
  ['Harsh Vora', 'Referral', '2BHK'],
  ['Neha Gandhi', 'Website', '3BHK'],
  ['Yash Modi', 'Property portal', '2BHK'],
  ['Kavya Pandya', 'Walk-in', '2BHK'],
  ['Dev Amin', 'Website', '3BHK'],
  ['Zoya Khan', 'Referral', '3BHK'],
  ['Om Chauhan', 'Property portal', '2BHK'],
  ['Pooja Rana', 'Walk-in', '2BHK'],
] as const;

/** Suppliers and contractors (fictional; GSTINs follow the format, not real businesses). */
const VENDORS = [
  {
    name: 'Shree Cement & Steel',
    isSupplier: true,
    category: 'Cement & steel',
    gstin: '24AAACS1234A1Z5',
    paymentTermsDays: 30,
  },
  {
    name: 'Patel Sand & Aggregates',
    isSupplier: true,
    category: 'Sand & aggregates',
    paymentTermsDays: 15,
  },
  {
    name: 'Mehta Electricals',
    isSupplier: true,
    isContractor: true,
    category: 'Electrical',
    paymentTermsDays: 30,
  },
  { name: 'Kale Masonry Works', isContractor: true, category: 'Masonry', paymentTermsDays: 7 },
  {
    name: 'Desai Plumbing Contractors',
    isContractor: true,
    category: 'Plumbing',
    paymentTermsDays: 15,
  },
] as const;

/** Follow-ups on the first leads: one overdue, the rest over the coming days. */
const FOLLOW_UPS = [
  { inHours: -26, note: 'Call back about pricing' },
  { inHours: 3, note: 'Share floor plans' },
  { inHours: 20, note: 'Confirm site visit' },
  { inHours: 50, note: 'Send payment plan' },
  { inHours: 100, note: 'Discuss home loan' },
];

/** Sales: months ago, day of month, tower, payment progress. */
const SALES: [number, number, 'A' | 'B', 'paid' | 'part' | 'unpaid'][] = [
  [5, 6, 'A', 'paid'],
  [5, 19, 'B', 'paid'],
  [4, 9, 'A', 'part'],
  [3, 4, 'B', 'paid'],
  [3, 22, 'A', 'unpaid'],
  [2, 11, 'A', 'paid'],
  [2, 25, 'B', 'part'],
  [1, 8, 'A', 'paid'],
  [1, 20, 'B', 'paid'],
  [0, 3, 'A', 'paid'],
];

/** Common site materials with an opening quantity and rate (fictional figures). */
const MATERIALS = [
  {
    item: { name: 'Cement OPC 53 grade', category: 'Cement', unit: 'BAG', reorderLevel: '200' },
    opening: '850',
    rate: '395',
  },
  {
    item: { name: 'TMT bar Fe500D 12 mm', category: 'Steel', unit: 'TONNE', reorderLevel: '5' },
    opening: '18.5',
    rate: '58500',
  },
  {
    item: { name: 'River sand', category: 'Aggregates', unit: 'CFT', reorderLevel: '1000' },
    opening: '4200',
    rate: '62',
  },
  {
    item: { name: 'Aggregate 20 mm', category: 'Aggregates', unit: 'CFT', reorderLevel: '1000' },
    opening: '3600',
    rate: '48',
  },
  {
    item: { name: 'AAC block 600x200x150', category: 'Masonry', unit: 'NOS', reorderLevel: '2000' },
    opening: '9500',
    rate: '54',
  },
  {
    item: {
      name: 'Vitrified tile 600x600',
      category: 'Finishes',
      unit: 'BOX',
      reorderLevel: '100',
    },
    opening: '340',
    rate: '620',
  },
] as const;

export interface SampleGeneratorDeps {
  prisma: PrismaClient;
  kycBox: SecretBox;
}

export async function generateSampleData(deps: SampleGeneratorDeps, ctx: TenantContext) {
  const { prisma } = deps;
  const projects = createProjectsService(prisma);
  const inventory = createInventoryService(prisma);
  const customers = createCustomersService(deps);
  const leads = createLeadsService(prisma);
  const sources = createLeadSourcesService(prisma);
  const followUps = createFollowUpsService(prisma);
  const plans = createPaymentPlansService(prisma);
  const bookings = createBookingsService(prisma);
  const invoices = createInvoicesService(prisma);
  const payments = createPaymentsService(prisma);
  const today = localDay(new Date(), TZ);

  // ── Project and inventory ─────────────────────────────────────────────────────
  const project = await projects.create(
    ctx,
    input(projectInputSchema, {
      name: 'Green Meadows',
      code: 'GM',
      projectType: 'RESIDENTIAL',
      status: 'UNDER_CONSTRUCTION',
      addressLine: 'Near Science City Road',
      city: 'Ahmedabad',
      state: 'Gujarat',
      pincode: '380060',
    }),
  );
  const unitIds: Record<'A' | 'B', string[]> = { A: [], B: [] };
  for (const [code, configuration, basePrice, carpetArea] of [
    ['A', '2BHK', '5800000', '720'],
    ['B', '3BHK', '7600000', '1050'],
  ] as const) {
    const building = await inventory.createBuilding(
      ctx,
      project.id,
      input(buildingInputSchema, { name: `Tower ${code}`, code, kind: 'TOWER', highestLevel: 7 }),
    );
    await inventory.bulkCreateUnits(
      ctx,
      building.id,
      input(bulkUnitsSchema, {
        floorFrom: 0,
        floorTo: 7,
        unitsPerFloor: 4,
        unitType: 'APARTMENT',
        configuration,
        carpetArea,
        basePrice,
      }),
    );
    const rows = await withTenant(prisma, ctx, (tx) =>
      tx.propertyUnit.findMany({
        where: { organizationId: ctx.organizationId, buildingId: building.id },
        select: { id: true },
        orderBy: { unitNumber: 'asc' },
      }),
    );
    unitIds[code] = rows.map((r) => r.id);
  }
  const nextUnit = (tower: 'A' | 'B') => {
    const id = unitIds[tower].shift();
    if (!id) throw new Error(`Sample data: tower ${tower} has no free unit`);
    return id;
  };

  const plan = await plans.create(
    ctx,
    input(paymentPlanInputSchema, {
      name: 'Construction linked 10-40-50',
      milestones: [
        { label: 'Booking amount', percentage: '10', trigger: 'ON_BOOKING' },
        { label: 'Within 30 days', percentage: '40', trigger: 'DAYS_AFTER_BOOKING', daysAfter: 30 },
        { label: 'On possession', percentage: '50', trigger: 'ON_STAGE' },
      ],
    }),
  );

  // ── Customers ────────────────────────────────────────────────────────────────
  const buyers: CustomerDto[] = [];
  for (const [i, [fullName, occupation, city]] of CUSTOMERS.entries()) {
    buyers.push(
      await customers.create(
        ctx,
        input(customerInputSchema, {
          fullName,
          phone: `90000${String(10001 + i)}`,
          email: `${fullName.toLowerCase().replace(' ', '.')}@example.com`,
          occupation,
          city,
          state: 'Gujarat',
        }),
      ),
    );
  }

  // ── Sales over the last six months ───────────────────────────────────────────
  const [bank] = (await payments.depositAccounts(ctx)).filter((a) => a.systemKey === 'BANK');
  if (!bank) throw new Error('Sample data: no bank account');
  const pay = (booking: BookingDto, amount: string, paymentDate: string, ref: string) =>
    payments.record(
      ctx,
      uuidv7(),
      input(paymentRecordSchema, {
        bookingId: booking.id,
        amount,
        mode: 'NEFT',
        referenceNumber: ref,
        paymentDate,
        depositAccountId: bank.id,
      }),
    );
  const demand = async (booking: BookingDto, row: number, issueDate: string, dueDate: string) => {
    const scheduleItemId = booking.schedule[row]?.id;
    const draft = await invoices.create(
      ctx,
      input(invoiceCreateSchema, {
        bookingId: booking.id,
        scheduleItemIds: [scheduleItemId],
        dueDate,
      }),
    );
    return invoices.issue(
      ctx,
      draft.id,
      input(invoiceIssueSchema, { version: draft.version, issueDate }),
    );
  };

  for (const [i, [monthsAgo, dayOfMonth, tower, progress]] of SALES.entries()) {
    const saleDay = dayInMonth(today, monthsAgo, dayOfMonth);
    const customer = buyers[i];
    if (!customer) break;
    const held = await bookings.hold(
      ctx,
      input(bookingHoldSchema, { unitId: nextUnit(tower), customerId: customer.id }),
    );
    let booking = await bookings.confirm(
      ctx,
      held.id,
      input(bookingConfirmSchema, { paymentPlanId: plan.id, version: held.version }),
    );
    // Move the sale (and its dated instalments) back to the sale day.
    const shift = daysBetween(today, saleDay);
    if (shift !== 0) {
      await withTenant(prisma, ctx, async (tx) => {
        const at = new Date(`${saleDay}T11:00:00+05:30`);
        await tx.booking.update({
          where: { id: booking.id },
          data: { createdAt: at, confirmationRequestedAt: at, confirmedAt: at },
          select: { id: true },
        });
        await tx.$executeRaw`
          UPDATE booking_schedule_items SET due_date = due_date + ${shift}::int
          WHERE organization_id = ${ctx.organizationId}::uuid
            AND booking_id = ${booking.id}::uuid AND due_date IS NOT NULL`;
      });
      booking = await bookings.get(ctx, booking.id);
    }

    // Booking amount: demanded on the sale day, paid three days later.
    const first = await demand(booking, 0, saleDay, addDays(saleDay, 7));
    await pay(booking, first.total, minDay(addDays(saleDay, 3), today), `SAMPLE-${i + 1}-1`);

    // Second instalment, 30 days after the sale, once that day has come.
    const secondIssue = addDays(saleDay, 30);
    if (secondIssue <= today) {
      const second = await demand(booking, 1, secondIssue, addDays(secondIssue, 15));
      const paidOn = minDay(addDays(secondIssue, 12), today);
      if (progress === 'paid') await pay(booking, second.total, paidOn, `SAMPLE-${i + 1}-2`);
      if (progress === 'part') {
        const half = new Prisma.Decimal(second.total).div(2).toDecimalPlaces(0).toFixed(2);
        await pay(booking, half, paidOn, `SAMPLE-${i + 1}-2`);
      }
    }
  }

  // Two live holds (they expire on their own after the hold period).
  for (const [i, tower] of (['A', 'B'] as const).entries()) {
    const customer = buyers[SALES.length + i];
    if (customer) {
      await bookings.hold(
        ctx,
        input(bookingHoldSchema, { unitId: nextUnit(tower), customerId: customer.id }),
      );
    }
  }

  // ── Leads and follow-ups ─────────────────────────────────────────────────────
  const sourceList = await sources.list(ctx);
  const sourceId = (name: string) => sourceList.find((s) => s.name === name)?.id ?? null;
  for (const [i, [fullName, source, configuration]] of LEADS.entries()) {
    const lead = await leads.create(
      ctx,
      input(leadInputSchema, {
        fullName,
        phone: `90000${String(20001 + i)}`,
        city: 'Ahmedabad',
        sourceId: sourceId(source),
        projectId: project.id,
        preferredUnitType: 'APARTMENT',
        preferredConfiguration: configuration,
      }),
    );
    const created = new Date(`${dayInMonth(today, i % 6, 2 + i * 2)}T10:00:00+05:30`);
    await withTenant(prisma, ctx, (tx) =>
      tx.lead.update({
        where: { id: lead.id },
        data: { createdAt: created },
        select: { id: true },
      }),
    );
    const followUp = FOLLOW_UPS[i];
    if (followUp) {
      await followUps.create(
        ctx,
        lead.id,
        input(followUpInputSchema, {
          dueAt: new Date(Date.now() + followUp.inHours * 60 * 60 * 1000).toISOString(),
          note: followUp.note,
        }),
      );
    }
  }

  // ── Vendors & contractors ─────────────────────────────────────────────────────
  const vendors = createVendorsService({ prisma, bankBox: deps.kycBox });
  for (const [i, v] of VENDORS.entries()) {
    const vendor = await vendors.create(
      ctx,
      input(vendorInputSchema, {
        ...v,
        contactName: 'Sales desk',
        phone: `90000${String(20001 + i)}`,
        city: 'Ahmedabad',
        state: 'Gujarat',
      }),
    );
    // One bank account waiting for approval: someone other than the owner who entered it
    // has to approve it (four-eyes), which shows how bank changes are guarded.
    if (i === 0) {
      await vendors.requestBankAccount(
        ctx,
        vendor.id,
        input(vendorBankAccountInputSchema, {
          accountHolderName: v.name,
          bankName: 'Sample Bank',
          ifsc: 'SMPL0000001',
          accountNumber: '000012345678',
        }),
      );
    }
  }

  // ── Materials inventory ───────────────────────────────────────────────────────
  const stock = createStockService(prisma);
  const central = await stock.createWarehouse(
    ctx,
    input(warehouseInputSchema, { code: 'CENTRAL', name: 'Central store', address: 'Naroda GIDC' }),
  );
  await stock.createWarehouse(
    ctx,
    input(warehouseInputSchema, {
      code: 'GM-SITE',
      name: 'Green Meadows site store',
      projectId: project.id,
    }),
  );
  const items: InventoryItemDto[] = [];
  for (const item of MATERIALS) {
    items.push(await stock.createItem(ctx, input(inventoryItemInputSchema, item.item)));
  }
  // Opening stock waits for approval by someone other than the owner who entered it
  // (four-eyes), so the sample shows how adjustments are guarded.
  await stock.requestAdjustment(
    ctx,
    input(stockAdjustmentSchema, {
      warehouseId: central.id,
      reason: 'OPENING_STOCK',
      documentDate: today,
      notes: 'Stock counted at the central store',
      lines: MATERIALS.map((m, i) => ({
        itemId: items[i]?.id,
        quantity: m.opening,
        direction: 'IN',
        unitCost: m.rate,
      })),
    }),
  );

  return { projectId: project.id };
}
