import { EncryptionService } from '../../infra/crypto/encryption.service.js';
import { testEnv } from '../auth/testing/fakes.js';
import { purposeOfKey } from '../media/media.service.js';
import { gstinMatchesPan, isValidGstin, kycMissing, requiredDocTypes, slugify, unapprovedRequiredDocs, type KycSnapshot } from './kyc.js';
import { vendorCan } from './vendor-access.js';
import { nextVendorStatus } from './vendor-status.js';

const READY: KycSnapshot = {
  businessName: 'Lotus Convention Centre',
  cityId: 'c1',
  address: { line1: 'NH 66' },
  hasLocation: true,
  gstin: null,
  panLast4: '939F',
  fssaiNo: null,
  categoryCount: 1,
  categoryRequiredDocs: [],
  documents: [
    { docType: 'ID_PROOF', status: 'PENDING' },
    { docType: 'PAN', status: 'PENDING' },
    { docType: 'BANK_PROOF', status: 'PENDING' },
  ],
  hasPrimaryBank: true,
};

describe('KYC rules', () => {
  it('validates GSTIN check digit and PAN linkage', () => {
    expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true);
    expect(isValidGstin('27AAPFU0939F1ZW')).toBe(false); // wrong check digit
    expect(isValidGstin('27AAPFU0939F1Z')).toBe(false);
    expect(gstinMatchesPan('27AAPFU0939F1ZV', 'AAPFU0939F')).toBe(true);
    expect(gstinMatchesPan('27AAPFU0939F1ZV', 'AAPFU0939G')).toBe(false);
  });

  it('is ready to submit with base documents', () => {
    expect(kycMissing(READY)).toEqual([]);
  });

  it('requires GST certificate when GSTIN is given, and category-required docs (e.g. FSSAI for catering)', () => {
    const caterer = { ...READY, gstin: '27AAPFU0939F1ZV', categoryRequiredDocs: ['FSSAI' as const] };
    expect(requiredDocTypes(caterer)).toEqual(expect.arrayContaining(['GST_CERT', 'FSSAI']));
    expect(kycMissing(caterer).map((m) => m.field)).toEqual(expect.arrayContaining(['fssai_no', 'documents.GST_CERT', 'documents.FSSAI']));
  });

  it('treats rejected documents as missing and lists other gaps', () => {
    const s = { ...READY, hasLocation: false, hasPrimaryBank: false, documents: [{ docType: 'PAN' as const, status: 'REJECTED' as const }] };
    expect(kycMissing(s).map((m) => m.field)).toEqual(
      expect.arrayContaining(['bank_account', 'documents.PAN', 'documents.ID_PROOF', 'documents.BANK_PROOF']),
    );
  });

  it('does not require a map pin to submit (self sign-up has no map)', () => {
    expect(kycMissing({ ...READY, hasLocation: false }).map((m) => m.field)).not.toContain('location');
  });

  it('approval needs every required type approved', () => {
    expect(unapprovedRequiredDocs(READY)).toEqual(['ID_PROOF', 'PAN', 'BANK_PROOF']);
    const approved = { ...READY, documents: READY.documents.map((d) => ({ ...d, status: 'APPROVED' as const })) };
    expect(unapprovedRequiredDocs(approved)).toEqual([]);
  });

  it('slugifies business names', () => {
    expect(slugify('Sree Krishna Caterers & Events, Thrissur')).toBe('sree-krishna-caterers-events-thrissur');
    expect(slugify('ശ്രീ')).toBe('vendor');
  });
});

describe('vendor status machine', () => {
  it('follows DRAFT → PENDING → UNDER_REVIEW → APPROVED → ACTIVE', () => {
    expect(nextVendorStatus('DRAFT', 'SUBMIT')).toBe('PENDING');
    expect(nextVendorStatus('PENDING', 'START_REVIEW')).toBe('UNDER_REVIEW');
    expect(nextVendorStatus('UNDER_REVIEW', 'APPROVE')).toBe('APPROVED');
    expect(nextVendorStatus('APPROVED', 'ACTIVATE')).toBe('ACTIVE');
  });

  it('supports rejection, resubmission, suspension and reactivation', () => {
    expect(nextVendorStatus('UNDER_REVIEW', 'REJECT')).toBe('REJECTED');
    expect(nextVendorStatus('REJECTED', 'SUBMIT')).toBe('RESUBMITTED');
    expect(nextVendorStatus('RESUBMITTED', 'START_REVIEW')).toBe('UNDER_REVIEW');
    expect(nextVendorStatus('ACTIVE', 'SUSPEND')).toBe('SUSPENDED');
    expect(nextVendorStatus('SUSPENDED', 'REACTIVATE')).toBe('APPROVED');
  });

  it('rejects illegal jumps', () => {
    expect(() => nextVendorStatus('DRAFT', 'APPROVE')).toThrow(expect.objectContaining({ code: 'INVALID_STATE_TRANSITION' }));
    expect(() => nextVendorStatus('PENDING', 'APPROVE')).toThrow();
    expect(() => nextVendorStatus('SUSPENDED', 'SUBMIT')).toThrow();
  });
});

describe('vendor staff permissions', () => {
  it('matches docs/06 §9.3', () => {
    expect(vendorCan('OWNER', 'bank:manage')).toBe(true);
    expect(vendorCan('MANAGER', 'bank:manage')).toBe(false);
    expect(vendorCan('ACCOUNTANT', 'finance:read')).toBe(true);
    expect(vendorCan('COORDINATOR', 'finance:read')).toBe(false);
    expect(vendorCan('CREW', 'bookings:manage')).toBe(false);
    expect(vendorCan('CREW', 'bookings:read_assigned')).toBe(true);
  });
});

describe('EncryptionService', () => {
  const enc = new EncryptionService(testEnv());

  it('round-trips and uses a fresh IV each time', () => {
    const a = enc.encrypt('ABCDE1234F');
    expect(enc.decrypt(a)).toBe('ABCDE1234F');
    expect(Buffer.from(a).equals(Buffer.from(enc.encrypt('ABCDE1234F')))).toBe(false);
    expect(Buffer.from(a).toString('utf8')).not.toContain('ABCDE1234F');
  });

  it('detects tampering', () => {
    const a = enc.encrypt('123456789012');
    a[a.length - 1] ^= 1;
    expect(() => enc.decrypt(a)).toThrow();
  });
});

describe('media purposes', () => {
  it('derives purpose from storage key prefix', () => {
    expect(purposeOfKey('kyc/u1/x.pdf')).toBe('KYC_DOCUMENT');
    expect(purposeOfKey('services/video/u1/x.mp4')).toBe('SERVICE_VIDEO');
    expect(purposeOfKey('services/img/u1/x.jpg')).toBe('SERVICE_IMAGE');
    expect(purposeOfKey('other/x')).toBeUndefined();
  });
});
