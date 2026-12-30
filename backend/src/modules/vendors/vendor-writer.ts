import type { VendorInput } from '@buildora/shared';
import { diffFields, redactedChanges, type AuditFields } from '../audit/audit.writer.js';

export const VENDOR_SEQUENCE_KEY = 'vendor';
export const VENDOR_CODE_PREFIX = 'VEN';

/** Column values for a vendor from validated input. */
export function vendorData(input: VendorInput) {
  return {
    name: input.name,
    legalName: input.legalName ?? null,
    isSupplier: input.isSupplier,
    isContractor: input.isContractor,
    category: input.category ?? null,
    gstin: input.gstin ?? null,
    pan: input.pan ?? null,
    contactName: input.contactName ?? null,
    phone: input.phone ?? null,
    email: input.email ?? null,
    addressLine: input.addressLine ?? null,
    city: input.city ?? null,
    state: input.state ?? null,
    pincode: input.pincode ?? null,
    paymentTermsDays: input.paymentTermsDays ?? null,
    notes: input.notes ?? null,
  };
}

type VendorAuditSource = ReturnType<typeof vendorData>;

/**
 * Contact details of the vendor's people: the audit log records only THAT these
 * changed, never their values (same rule as customers).
 */
const VENDOR_PERSONAL_FIELDS = ['phone', 'email', 'addressLine', 'pincode', 'notes'] as const;

const personal = (r: VendorAuditSource): Record<string, string | null> => ({
  phone: r.phone,
  email: r.email,
  addressLine: r.addressLine,
  pincode: r.pincode,
  notes: r.notes,
});

/** Business fields of a vendor (registered names and tax numbers are public records). */
const auditFields = (r: VendorAuditSource): AuditFields => ({
  name: r.name,
  legalName: r.legalName,
  isSupplier: r.isSupplier,
  isContractor: r.isContractor,
  category: r.category,
  gstin: r.gstin,
  pan: r.pan,
  contactName: r.contactName,
  city: r.city,
  state: r.state,
  paymentTermsDays: r.paymentTermsDays,
});

/** Audit before/after (`before` null = created); null when nothing changed. */
export function vendorAuditChanges(
  before: VendorAuditSource | null,
  after: VendorAuditSource,
): { before: AuditFields; after: AuditFields } | null {
  const details = before
    ? diffFields(auditFields(before), auditFields(after))
    : { before: {}, after: auditFields(after) };
  const hidden = redactedChanges(
    VENDOR_PERSONAL_FIELDS,
    before ? personal(before) : {},
    personal(after),
  );
  const changes = {
    before: { ...details?.before, ...hidden.before },
    after: { ...details?.after, ...hidden.after },
  };
  return Object.keys(changes.after).length > 0 ? changes : null;
}
