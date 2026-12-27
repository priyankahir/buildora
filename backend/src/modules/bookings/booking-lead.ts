import type { TenantTx } from '../../database/tenant.js';
import type { TenantContext } from '../../types/context.js';
import { autoMoveStatus, closeOutLead } from '../crm/crm-common.js';

/**
 * Bookings move their lead along (docs/BUSINESS_WORKFLOWS.md §1.1). The booking member
 * may not hold CRM permissions, so the lead is locked and read here directly (lock order
 * unit → booking → lead; the CRM module never locks units or bookings).
 */
async function lockLeadRow(tx: TenantTx, ctx: TenantContext, leadId: string) {
  await tx.$queryRaw`SELECT id FROM leads
                     WHERE id = ${leadId}::uuid AND organization_id = ${ctx.organizationId}::uuid
                     FOR UPDATE`;
  return tx.lead.findFirst({
    where: { id: leadId, organizationId: ctx.organizationId },
    select: { id: true, fullName: true, status: true, deletedAt: true },
  });
}

/** Confirmation: the lead is WON; its pending follow-ups and visits are no longer needed. */
export async function markLeadWon(
  tx: TenantTx,
  ctx: TenantContext,
  leadId: string,
  bookingLabel: string,
): Promise<void> {
  const lead = await lockLeadRow(tx, ctx, leadId);
  if (!lead || lead.deletedAt || lead.status === 'WON') return;
  await closeOutLead(tx, ctx, lead.id, `Booking ${bookingLabel} confirmed`);
  await autoMoveStatus(tx, ctx, lead, 'WON', `Booking ${bookingLabel} confirmed`);
}

/**
 * Cancellation: a WON lead goes back to NEGOTIATION (and can be worked again) unless
 * another sold booking still comes from it.
 */
export async function reopenLeadAfterCancellation(
  tx: TenantTx,
  ctx: TenantContext,
  leadId: string,
  bookingId: string,
  bookingLabel: string,
): Promise<void> {
  const lead = await lockLeadRow(tx, ctx, leadId);
  if (!lead || lead.deletedAt || lead.status !== 'WON') return;
  const otherSale = await tx.booking.count({
    where: {
      organizationId: ctx.organizationId,
      leadId,
      id: { not: bookingId },
      status: { in: ['CONFIRMED', 'AGREEMENT_SIGNED', 'REGISTERED'] },
    },
  });
  if (otherSale > 0) return;
  await autoMoveStatus(tx, ctx, lead, 'NEGOTIATION', `Booking ${bookingLabel} cancelled`);
}
