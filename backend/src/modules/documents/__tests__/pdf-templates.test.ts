import { describe, expect, it } from 'vitest';
import { calendarDate, indiaDate, indianNumber, inr, type Letterhead } from '../pdf/layout.js';
import { isPdf, renderPdf } from '../pdf/pdf-engine.js';
import { bookingFormDocument, receiptDocument, type ReceiptData } from '../pdf/templates.js';

const letterhead: Letterhead = {
  name: 'Sunrise Builders',
  legalName: null,
  gstin: null,
  addressLine: null,
  city: null,
  state: null,
  pincode: null,
  phone: null,
  email: null,
  website: null,
  reraNumber: null,
  bankAccountName: null,
  bankName: null,
  bankAccountNumber: null,
  bankIfsc: null,
  bankBranch: null,
  letterFooter: null,
  logoDataUrl: null,
};

const unit = {
  projectName: 'Sunrise Heights',
  projectCode: 'SH',
  projectReraNumber: null,
  projectAddress: null,
  buildingName: 'Tower A',
  unitNumber: '101',
  floorLabel: '1st',
  unitType: 'Apartment',
  configuration: null,
  carpetArea: null,
  builtUpArea: null,
  superBuiltUpArea: null,
  plotArea: null,
  facing: null,
};

const receipt: ReceiptData = {
  letterhead,
  receiptNumber: 'RCT-00001',
  issuedAt: new Date('2026-12-30T20:00:00Z'),
  copyType: 'ORIGINAL',
  paymentNumber: 'PAY-00001',
  paymentDate: '2026-12-30',
  clearedDate: '2026-12-30',
  amount: '100000.00',
  modeLabel: 'NEFT',
  referenceNumber: 'UTR1',
  bankName: null,
  voidReason: null,
  customer: { name: 'Asha', code: 'CUS-00001', phone: null, email: null, address: null },
  bookingNumber: 'BKG-00001',
  unit,
  allocations: [],
  unallocated: '100000.00',
  generatedAt: new Date('2026-12-30T10:00:00Z'),
};

describe('PDF formats', () => {
  it('groups rupees the Indian way, exactly', () => {
    expect(indianNumber('0')).toBe('0.00');
    expect(indianNumber('999')).toBe('999.00');
    expect(indianNumber('1000')).toBe('1,000.00');
    expect(indianNumber('100000')).toBe('1,00,000.00');
    expect(indianNumber('1250000.5')).toBe('12,50,000.50');
    expect(indianNumber('123456789012.34')).toBe('1,23,45,67,89,012.34');
    expect(indianNumber('-4500.05')).toBe('-4,500.05');
    expect(inr('808500.00')).toBe('₹ 8,08,500.00');
    expect(() => indianNumber('12abc')).toThrow();
  });

  it('prints calendar dates as written and moments in India time', () => {
    expect(calendarDate('2026-01-05')).toBe('5 Jan 2026');
    expect(calendarDate(null)).toBe('—');
    // 20:00 UTC on 30 Dec is already 31 Dec in India (UTC+05:30).
    expect(indiaDate(new Date('2026-12-30T20:00:00Z'))).toBe('31 Dec 2026');
  });
});

describe('PDF templates', () => {
  const text = (def: unknown) => JSON.stringify(def);

  it('marks reprints DUPLICATE and void receipts with a watermark', () => {
    expect(text(receiptDocument(receipt))).toContain('ORIGINAL');
    const duplicate = receiptDocument({ ...receipt, copyType: 'DUPLICATE' });
    expect(text(duplicate)).toContain('DUPLICATE COPY');
    const voided = receiptDocument({ ...receipt, voidReason: 'cheque bounced on 2026-12-31' });
    expect(voided.watermark).toMatchObject({ text: 'VOID' });
    expect(text(voided)).toContain('VOID — cheque bounced');
    expect(text(receiptDocument(receipt))).toContain('One Lakh Rupees Only');
  });

  it('leaves blank lines for contact details the viewer may not see', () => {
    const def = bookingFormDocument({
      letterhead,
      bookingNumber: 'BKG-00001',
      statusLabel: 'On hold',
      bookingDate: '2026-12-30',
      confirmedDate: null,
      customer: receipt.customer,
      coApplicants: [],
      unit,
      price: null,
      paymentPlanName: null,
      schedule: [],
      bookingAmount: null,
      bookingAmountReference: null,
      salesPerson: null,
      channelPartner: null,
      agreementDate: null,
      agreementNumber: null,
      generatedAt: new Date(),
    });
    expect(text(def)).toContain('______');
    expect(text(def)).not.toContain('Price');
  });

  it('renders a real PDF', async () => {
    expect(isPdf(await renderPdf(receiptDocument(receipt)))).toBe(true);
  });
});
