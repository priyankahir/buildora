import {
  normalizeEmail,
  normalizePhone,
  type CursorPageMeta,
  type CustomerDetailDto,
  type CustomerDto,
  type CustomerInput,
  type CustomerLeadRefDto,
  type CustomerListQuery,
  type CustomerUpdateInput,
  type DuplicateCustomerMatchDto,
  type DuplicateQuery,
} from '@buildora/shared';
import { ErrorCode } from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { SecretBox } from '../../shared/secret-box.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { hasProjectPermission } from '../authz/project-access.js';
import { canViewLead } from '../crm/lead-access.js';
import { countLiveBookingsOfCustomer } from '../bookings/bookings.service.js';
import { versionConflict } from '../projects/projects.service.js';
import { createCustomerKycService } from './customer-kyc.service.js';
import {
  assertNotArchived,
  customerLabel,
  loadCustomer,
  loadCustomerForChange,
} from './customer-loaders.js';
import { customerAuditChanges, customerData, createCustomerRecord } from './customer-writer.js';
import { toCustomerDto, toKycDto } from './customers.mapper.js';
import {
  findCustomer,
  findDuplicateCustomers,
  findKyc,
  findLinkedLeads,
  listCustomers,
} from './customers.repository.js';

/** Most matches returned by a duplicate check. */
export const MAX_DUPLICATE_MATCHES = 10;
/** Most linked leads shown on a customer's profile (newest first). */
export const MAX_LINKED_LEADS = 100;

type LinkedLeadRow = Awaited<ReturnType<typeof findLinkedLeads>>[number];

/**
 * A linked lead as the caller may see it. Leads the caller cannot open (lead-access.ts)
 * are still listed — they belong to this customer — but as a name only: the project name
 * is shown only when the caller can see that project.
 */
function toLeadRef(ctx: TenantContext, lead: LinkedLeadRow): CustomerLeadRefDto {
  const canView = canViewLead(ctx, lead);
  const projectVisible =
    lead.projectId !== null &&
    (canView ||
      hasProjectPermission(ctx, lead.projectId, 'project.view') ||
      hasProjectPermission(ctx, lead.projectId, 'property.view'));
  return {
    id: lead.id,
    fullName: lead.fullName,
    status: lead.status,
    projectName: projectVisible ? (lead.project?.name ?? null) : null,
    canView,
  };
}

async function reloadCustomer(tx: TenantTx, ctx: TenantContext, customerId: string) {
  const row = await findCustomer(tx, ctx.organizationId, customerId);
  if (!row) throw new Error('Customer missing after it was written.');
  return row;
}

/**
 * Customers & KYC (Phase 6.2). Customers belong to the organization (not to a project):
 * every route requires its permission organization-wide. `kycBox` encrypts full PAN
 * numbers (KYC_ENCRYPTION_KEY).
 */
export function createCustomersService(deps: { prisma: PrismaClient; kycBox: SecretBox }) {
  const { prisma } = deps;

  return {
    async list(
      ctx: TenantContext,
      query: CustomerListQuery,
    ): Promise<{ items: CustomerDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const rows = await listCustomers(tx, ctx.organizationId, query);
        const page = toCursorPage(rows, query);
        return { items: page.items.map(toCustomerDto), meta: page.meta };
      });
    },

    /**
     * Active customers sharing the phone (normalised) or email: an advisory warning
     * while entering a customer, never a block.
     */
    async duplicates(
      ctx: TenantContext,
      query: DuplicateQuery,
    ): Promise<DuplicateCustomerMatchDto[]> {
      const phoneNormalized = normalizePhone(query.phone);
      const emailNormalized = normalizeEmail(query.email);
      if (!phoneNormalized && !emailNormalized) return [];
      const rows = await withTenant(prisma, ctx, (tx) =>
        findDuplicateCustomers(
          tx,
          ctx.organizationId,
          { phoneNormalized, emailNormalized },
          { excludeCustomerId: query.excludeCustomerId, limit: MAX_DUPLICATE_MATCHES },
        ),
      );
      return rows.map((r) => {
        const matchedOn: DuplicateCustomerMatchDto['matchedOn'] = [];
        if (phoneNormalized && r.phoneNormalized === phoneNormalized) matchedOn.push('phone');
        if (emailNormalized && r.emailNormalized === emailNormalized) matchedOn.push('email');
        return { id: r.id, customerCode: r.customerCode, fullName: r.fullName, matchedOn };
      });
    },

    /** Organization-wide `customer.create` (route). Possible duplicates never block. */
    async create(ctx: TenantContext, input: CustomerInput): Promise<CustomerDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const created = await createCustomerRecord(tx, ctx, input);
        return toCustomerDto(await reloadCustomer(tx, ctx, created.id));
      });
    },

    /** Profile with masked KYC and the leads linked to the customer. */
    async get(ctx: TenantContext, customerId: string): Promise<CustomerDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await loadCustomer(tx, ctx, customerId);
        // Sequential on purpose: one transaction = one connection, and parallel queries
        // on a single pg client are deprecated (removed in pg 9).
        const kyc = await findKyc(tx, ctx.organizationId, row.id);
        const leads = await findLinkedLeads(tx, ctx.organizationId, row.id, MAX_LINKED_LEADS);
        return {
          ...toCustomerDto(row),
          kyc: kyc ? toKycDto(kyc) : null,
          leads: leads.map((lead) => toLeadRef(ctx, lead)),
        };
      });
    },

    /** Replace the editable details (optimistic lock). Archived customers are read-only. */
    async update(
      ctx: TenantContext,
      customerId: string,
      input: CustomerUpdateInput,
    ): Promise<CustomerDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const before = await loadCustomerForChange(tx, ctx, customerId);
        assertNotArchived(before);
        const updated = await tx.customer.updateMany({
          where: { id: before.id, organizationId: ctx.organizationId, version: input.version },
          data: { ...customerData(input), version: { increment: 1 } },
        });
        if (updated.count === 0) throw versionConflict();
        const after = await reloadCustomer(tx, ctx, before.id);
        const changes = customerAuditChanges(before, after);
        if (changes) {
          await writeAudit(tx, ctx, {
            action: 'customer.updated',
            entityType: 'customer',
            entityId: after.id,
            entityLabel: customerLabel(after),
            ...changes,
          });
        }
        return toCustomerDto(after);
      });
    },

    /** Archive: hidden from lists and duplicate checks, read-only, kept for history. */
    async archive(ctx: TenantContext, customerId: string): Promise<void> {
      await withTenant(prisma, ctx, async (tx) => {
        const row = await loadCustomerForChange(tx, ctx, customerId);
        assertNotArchived(row);
        // Live bookings (held … registered) block archiving. Checked under the customer row
        // lock taken above; a new hold re-checks the customer is not archived.
        if ((await countLiveBookingsOfCustomer(tx, ctx.organizationId, row.id)) > 0) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'This customer has active bookings. Cancel or transfer them before archiving.',
          );
        }
        await tx.customer.updateMany({
          where: { id: row.id, organizationId: ctx.organizationId },
          data: { archivedAt: new Date(), version: { increment: 1 } },
        });
        await writeAudit(tx, ctx, {
          action: 'customer.archived',
          entityType: 'customer',
          entityId: row.id,
          entityLabel: customerLabel(row),
        });
      });
    },

    ...createCustomerKycService(deps),
  };
}

export type CustomersService = ReturnType<typeof createCustomersService>;
