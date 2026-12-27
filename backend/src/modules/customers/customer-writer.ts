import { normalizeEmail, normalizePhone, type CustomerInput } from '@buildora/shared';
import type { TenantTx } from '../../database/tenant.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import {
  diffFields,
  redactedChanges,
  writeAudit,
  type AuditFields,
} from '../audit/audit.writer.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';

export const CUSTOMER_SEQUENCE_KEY = 'customer';
export const CUSTOMER_CODE_PREFIX = 'CUS';

const toDate = (v: string | null | undefined) => (v ? new Date(`${v}T00:00:00.000Z`) : null);

/** Column values for a customer from validated input (normalised contact fields included). */
export function customerData(input: CustomerInput) {
  const phoneNormalized = normalizePhone(input.phone);
  // The Yup schema already rejects numbers normalizePhone cannot read.
  if (!phoneNormalized) throw new Error('customerData: phone was not validated');
  return {
    fullName: input.fullName,
    phone: input.phone,
    phoneNormalized,
    alternatePhone: input.alternatePhone ?? null,
    email: input.email ?? null,
    emailNormalized: normalizeEmail(input.email),
    dateOfBirth: toDate(input.dateOfBirth),
    occupation: input.occupation ?? null,
    addressLine: input.addressLine ?? null,
    city: input.city ?? null,
    state: input.state ?? null,
    pincode: input.pincode ?? null,
    notes: input.notes ?? null,
  };
}

interface CustomerAuditSource {
  fullName: string;
  phone: string;
  alternatePhone: string | null;
  email: string | null;
  dateOfBirth: Date | null;
  occupation: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  notes: string | null;
}

/**
 * Personal data of a customer: the audit log records only THAT these changed, never
 * their values (an auditor without `customer.view` must not read contact details).
 */
const CUSTOMER_PERSONAL_FIELDS = [
  'phone',
  'alternatePhone',
  'email',
  'dateOfBirth',
  'addressLine',
  'pincode',
  'notes',
] as const;

function customerPersonal(r: CustomerAuditSource): Record<string, string | null> {
  return {
    phone: r.phone,
    alternatePhone: r.alternatePhone,
    email: r.email,
    dateOfBirth: r.dateOfBirth ? r.dateOfBirth.toISOString().slice(0, 10) : null,
    addressLine: r.addressLine,
    pincode: r.pincode,
    notes: r.notes,
  };
}

/** Audit snapshot of a customer's non-personal fields (never contact details or KYC). */
function customerAuditFields(r: CustomerAuditSource): AuditFields {
  return {
    fullName: r.fullName,
    occupation: r.occupation,
    city: r.city,
    state: r.state,
  };
}

/**
 * Audit before/after for a customer change (`before` null = created): plain values for
 * the non-personal fields, "(previous value)" / "(new value)" markers for personal ones.
 * Returns null when nothing changed.
 */
export function customerAuditChanges(
  before: CustomerAuditSource | null,
  after: CustomerAuditSource,
): { before: AuditFields; after: AuditFields } | null {
  const empty: Record<string, string | null> = {};
  const details = before
    ? diffFields(customerAuditFields(before), customerAuditFields(after))
    : { before: {}, after: customerAuditFields(after) };
  const hidden = redactedChanges(
    CUSTOMER_PERSONAL_FIELDS,
    before ? customerPersonal(before) : empty,
    customerPersonal(after),
  );
  const changes = {
    before: { ...details?.before, ...hidden.before },
    after: { ...details?.after, ...hidden.after },
  };
  return Object.keys(changes.after).length > 0 ? changes : null;
}

/**
 * Create a customer inside the caller's `withTenant` transaction: allocates the next
 * gapless customer code, inserts the row and writes the `customer.created` audit entry.
 * The CALLER checks permissions (`customer.create`, organization-wide). Used by the
 * customers service and by lead conversion.
 */
export async function createCustomerRecord(
  tx: TenantTx,
  ctx: TenantContext,
  input: CustomerInput,
  audit: { fromLeadId?: string } = {},
): Promise<{ id: string; customerCode: string; fullName: string }> {
  const id = uuidv7();
  const value = await nextSequenceValue(tx, ctx.organizationId, CUSTOMER_SEQUENCE_KEY);
  const customerCode = formatSequence(CUSTOMER_CODE_PREFIX, value);
  const row = await tx.customer.create({
    data: {
      id,
      organizationId: ctx.organizationId,
      customerCode,
      createdByMemberId: ctx.memberId,
      ...customerData(input),
    },
    select: {
      id: true,
      customerCode: true,
      fullName: true,
      phone: true,
      alternatePhone: true,
      email: true,
      dateOfBirth: true,
      occupation: true,
      addressLine: true,
      city: true,
      state: true,
      pincode: true,
      notes: true,
    },
  });
  await writeAudit(tx, ctx, {
    action: 'customer.created',
    entityType: 'customer',
    entityId: id,
    entityLabel: `${row.customerCode} ${row.fullName}`,
    after: {
      customerCode: row.customerCode,
      ...customerAuditChanges(null, row)?.after,
      ...(audit.fromLeadId ? { fromLeadId: audit.fromLeadId } : {}),
    },
  });
  return { id: row.id, customerCode: row.customerCode, fullName: row.fullName };
}
