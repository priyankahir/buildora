import {
  maskAadhaarLast4,
  type CustomerDto,
  type CustomerKycDto,
  type MemberRefDto,
} from '@buildora/shared';
import type { CustomerRow, KycRow } from './customers.repository.js';

export function toMemberRef(member: { id: string; user: { fullName: string } }): MemberRefDto {
  return { id: member.id, name: member.user.fullName };
}

const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export function toCustomerDto(row: CustomerRow): CustomerDto {
  return {
    id: row.id,
    customerCode: row.customerCode,
    fullName: row.fullName,
    phone: row.phone,
    alternatePhone: row.alternatePhone,
    email: row.email,
    dateOfBirth: isoDay(row.dateOfBirth),
    occupation: row.occupation,
    addressLine: row.addressLine,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    notes: row.notes,
    kycStatus: row.kyc?.status ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdBy: toMemberRef(row.createdBy),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Masked KYC: the only shape in which identity numbers leave the API (except reveal). */
export function toKycDto(row: KycRow): CustomerKycDto {
  return {
    status: row.status,
    panMasked: row.panMasked,
    aadhaarMasked: row.aadhaarLast4 ? maskAadhaarLast4(row.aadhaarLast4) : null,
    rejectionReason: row.rejectionReason,
    verifiedBy: row.verifiedBy ? toMemberRef(row.verifiedBy) : null,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}
