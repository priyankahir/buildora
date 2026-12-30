import { maskAccountLast4, type VendorBankAccountDto, type VendorDto } from '@buildora/shared';
import { toMemberRef } from '../customers/customers.mapper.js';
import type { BankAccountRow, VendorRow } from './vendors.repository.js';

export function toVendorDto(row: VendorRow): VendorDto {
  const active = row.bankAccounts.find((b) => b.status === 'ACTIVE');
  return {
    id: row.id,
    vendorCode: row.vendorCode,
    name: row.name,
    legalName: row.legalName,
    isSupplier: row.isSupplier,
    isContractor: row.isContractor,
    category: row.category,
    gstin: row.gstin,
    pan: row.pan,
    contactName: row.contactName,
    phone: row.phone,
    email: row.email,
    addressLine: row.addressLine,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    paymentTermsDays: row.paymentTermsDays,
    notes: row.notes,
    activeBankAccount: active
      ? {
          bankName: active.bankName,
          ifsc: active.ifsc,
          accountMasked: maskAccountLast4(active.accountLast4),
        }
      : null,
    bankChangePending: row.bankAccounts.some((b) => b.status === 'PENDING'),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdBy: toMemberRef(row.createdBy),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Masked: the only shape in which bank accounts leave the API (except the reveal). */
export function toBankAccountDto(row: BankAccountRow): VendorBankAccountDto {
  return {
    id: row.id,
    accountHolderName: row.accountHolderName,
    bankName: row.bankName,
    branch: row.branch,
    ifsc: row.ifsc,
    accountMasked: maskAccountLast4(row.accountLast4),
    status: row.status,
    requestedBy: toMemberRef(row.requestedBy),
    requestedAt: row.requestedAt.toISOString(),
    decidedBy: row.decidedBy ? toMemberRef(row.decidedBy) : null,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    rejectionReason: row.rejectionReason,
    version: row.version,
  };
}
