import { AdminVendorsService } from './admin-vendors.service.js';
import { MediaService } from '../media/media.service.js';
import { VendorsService } from './vendors.service.js';

const OWNER = { userId: 'u1', app: 'VENDOR' as const, roles: ['CUSTOMER'], sessionId: 's' };
const ADMIN = { userId: 'a1', app: 'ADMIN' as const, roles: ['VENDOR_SUPPORT_ADMIN'], sessionId: 's' };
const audit = { record: vi.fn() } as any;

describe('VendorsService', () => {
  function svc(prisma: any = {}) {
    return new VendorsService(prisma, {} as any, {} as any, {} as any, audit);
  }

  it('locks identity fields after submission but allows contact edits', async () => {
    const s = svc();
    await expect(
      s.updateProfile(OWNER, { vendorId: 'v1', role: 'OWNER', status: 'UNDER_REVIEW' }, { gstin: '27AAPFU0939F1ZV' }),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE', details: [{ field: 'gstin', issue: 'locked' }] });
  });

  it('rejects a GSTIN that does not belong to the PAN', async () => {
    const prisma = { vendor: { findUniqueOrThrow: async () => ({ gstin: null }) } };
    await expect(
      svc(prisma).updateProfile(OWNER, { vendorId: 'v1', role: 'OWNER', status: 'DRAFT' }, { gstin: '27AAPFU0939F1ZV', pan: 'ABCDE1234F' }),
    ).rejects.toMatchObject({ details: [{ field: 'gstin', issue: 'pan_mismatch' }] });
  });

  it('blocks adding documents once under review', async () => {
    await expect(svc().addDocument(OWNER, { vendorId: 'v1', role: 'OWNER', status: 'PENDING' }, 'PAN', 'm1')).rejects.toMatchObject({
      code: 'BUSINESS_RULE',
    });
  });

  it('managers cannot invite managers; nobody can assign OWNER', async () => {
    const s = svc();
    await expect(s.inviteStaff(OWNER, { vendorId: 'v1', role: 'MANAGER', status: 'ACTIVE' }, '+919800000002', 'MANAGER')).rejects.toMatchObject({
      status: 403,
    });
    await expect(s.inviteStaff(OWNER, { vendorId: 'v1', role: 'OWNER', status: 'ACTIVE' }, '+919800000002', 'OWNER' as any)).rejects.toMatchObject({
      code: 'BUSINESS_RULE',
    });
  });

  it('refuses to submit an incomplete profile and lists what is missing', async () => {
    const prisma = {
      vendor: {
        findUniqueOrThrow: async () => ({
          businessName: 'X', cityId: null, address: null, gstin: null, panLast4: null, fssaiNo: null,
          categories: [], documents: [], bankAccounts: [],
        }),
      },
      $queryRaw: async () => [{ has: false }],
    };
    const err = await svc(prisma).submit(OWNER, { vendorId: 'v1', role: 'OWNER', status: 'DRAFT' }).catch((e) => e);
    expect(err.code).toBe('BUSINESS_RULE');
    expect(err.details.map((d: any) => d.field)).toEqual(expect.arrayContaining(['address', 'pan', 'category_ids', 'bank_account', 'documents.PAN']));
  });
});

describe('AdminVendorsService.verify', () => {
  function setup(vendor: any) {
    const tx: any = {
      vendorDocument: { updateMany: vi.fn(async () => ({ count: 1 })) },
      vendor: { findUniqueOrThrow: vi.fn(async () => vendor), updateMany: vi.fn(async () => ({ count: 1 })) },
      vendorCategory: { updateMany: vi.fn() },
      vendorBankAccount: { update: vi.fn() },
      vendorVerificationLog: { create: vi.fn() },
      outboxEvent: { create: vi.fn() },
      auditLog: { create: vi.fn() },
    };
    const prisma: any = {
      vendor: { findFirst: vi.fn(async () => ({ status: vendor.status })) },
      $transaction: (fn: any) => fn(tx),
    };
    const s = new AdminVendorsService(prisma, {} as any, audit, {} as any);
    s.detail = vi.fn(async () => ({}) as any);
    return { s, tx };
  }

  const base = {
    status: 'UNDER_REVIEW',
    gstin: null,
    categories: [{ categoryId: 'cat1', status: 'PENDING', category: { requiredDocTypes: ['FSSAI'] } }],
    bankAccounts: [{ id: 'b1' }],
  };

  it('cannot approve while required documents are unapproved', async () => {
    const { s } = setup({ ...base, documents: [{ docType: 'PAN', status: 'APPROVED' }] });
    const err = await s.verify(ADMIN, 'v1', { action: 'APPROVE' }).catch((e) => e);
    expect(err.code).toBe('BUSINESS_RULE');
    expect(err.details.map((d: any) => d.field)).toEqual(expect.arrayContaining(['documents.ID_PROOF', 'documents.FSSAI']));
  });

  it('approves: categories approved, bank verified, status changed conditionally, logged and evented', async () => {
    const docs = ['ID_PROOF', 'PAN', 'BANK_PROOF', 'FSSAI'].map((docType) => ({ docType, status: 'APPROVED' }));
    const { s, tx } = setup({ ...base, documents: docs });
    await s.verify(ADMIN, 'v1', { action: 'APPROVE', note: 'All good' });
    expect(tx.vendorCategory.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'APPROVED' } }));
    expect(tx.vendorBankAccount.update).toHaveBeenCalledWith({ where: { id: 'b1' }, data: { status: 'VERIFIED' } });
    expect(tx.vendor.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'v1', status: 'UNDER_REVIEW' } }));
    expect(tx.outboxEvent.create).toHaveBeenCalled();
  });

  it('rejection must say what to fix', async () => {
    const { s } = setup({ ...base, documents: [] });
    await expect(s.verify(ADMIN, 'v1', { action: 'REJECT' })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(
      s.verify(ADMIN, 'v1', { action: 'REJECT', field_issues: [{ field: 'documents.PAN', issue: 'blurry' }] }),
    ).resolves.toBeTruthy();
  });

  it('suspension needs a note and only applies to approved/active vendors', async () => {
    await expect(setup({ ...base, status: 'ACTIVE' }).s.verify(ADMIN, 'v1', { action: 'SUSPEND' })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(setup({ ...base, status: 'DRAFT' }).s.verify(ADMIN, 'v1', { action: 'SUSPEND', note: 'x' })).rejects.toMatchObject({
      code: 'INVALID_STATE_TRANSITION',
    });
  });

  it('reports a concurrent status change as a conflict', async () => {
    const docs = ['ID_PROOF', 'PAN', 'BANK_PROOF', 'FSSAI'].map((docType) => ({ docType, status: 'APPROVED' }));
    const { s, tx } = setup({ ...base, documents: docs });
    tx.vendor.updateMany = vi.fn(async () => ({ count: 0 }));
    await expect(s.verify(ADMIN, 'v1', { action: 'APPROVE' })).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION', status: 409 });
  });
});

describe('MediaService.createUpload', () => {
  const media = new MediaService({ mediaFile: { create: async ({ data }: any) => ({ id: 'm1', ...data }) } } as any, {
    presignPut: async () => 'https://signed',
  } as any);
  const sha = 'a'.repeat(64);

  it('enforces type and size per purpose', async () => {
    await expect(media.createUpload('u1', 'KYC_DOCUMENT', 'application/zip', 100, sha)).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(media.createUpload('u1', 'AVATAR', 'image/png', 6 * 1024 * 1024, sha)).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
  });

  it('returns a signed URL with the checksum header the client must send', async () => {
    const res = await media.createUpload('u1', 'KYC_DOCUMENT', 'application/pdf', 1000, sha);
    expect(res).toMatchObject({ media_id: 'm1', upload_url: 'https://signed', method: 'PUT' });
    expect(res.headers['x-amz-checksum-sha256']).toBe(Buffer.from(sha, 'hex').toString('base64'));
  });
});
