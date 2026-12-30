import { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import type { TenantContext } from '../../types/context.js';
import { invalidField } from '../bookings/booking-common.js';
import { todayIn } from '../bookings/booking-pricing.js';
import { loadOrgTimeZone } from '../crm/crm-time.js';
import { systemAccounts, type LedgerLine } from '../finance/ledger.js';

export { forbidden, invalidState } from '../procurement/procurement-access.js';

export const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
export const ZERO = D(0);

/** Today's date (YYYY-MM-DD) in the organization's time zone. */
export async function orgToday(tx: TenantTx, organizationId: string): Promise<string> {
  return todayIn(await loadOrgTimeZone(tx, organizationId));
}

export const dateOnly = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** An active bank or cash account money can be paid from (creates system accounts first). */
export async function assertPayFromAccount(
  tx: TenantTx,
  ctx: TenantContext,
  accountId: string,
  field = 'paidFromAccountId',
): Promise<{ id: string; code: string; name: string }> {
  await systemAccounts(tx, ctx.organizationId);
  const account = await tx.account.findFirst({
    where: { id: accountId, organizationId: ctx.organizationId },
    select: { id: true, code: true, name: true, isDepositAccount: true, isActive: true },
  });
  if (!account?.isDepositAccount || !account.isActive) {
    throw invalidField(field, 'Choose an active bank or cash account');
  }
  return { id: account.id, code: account.code, name: account.name };
}

/** Ledger lines without the zero ones (a 0% GST or no TDS adds no line). */
export function nonZero(lines: LedgerLine[]): LedgerLine[] {
  return lines.filter((l) => (l.debit ?? ZERO).gt(0) || (l.credit ?? ZERO).gt(0));
}

/** A debit or credit line, whichever side the signed amount falls on. */
export function signedLine(
  accountId: string,
  signed: Prisma.Decimal,
  extra: Omit<LedgerLine, 'accountId' | 'debit' | 'credit'>,
): LedgerLine {
  return signed.gte(0)
    ? { accountId, debit: signed, ...extra }
    : { accountId, credit: signed.neg(), ...extra };
}
