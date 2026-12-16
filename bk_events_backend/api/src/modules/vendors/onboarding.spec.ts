import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { VendorOnboardingDto } from './dto/vendors.dto.js';
import { VendorsService, type OnboardingInput } from './vendors.service.js';

const USER = { userId: 'u1', app: 'VENDOR' as const, roles: ['CUSTOMER'], sessionId: 's' };
const CAT_PHOTO = '11111111-1111-4111-8111-111111111111';
const CAT_CATERING = '22222222-2222-4222-8222-222222222222';
const CITY = '33333333-3333-4333-8333-333333333333';
const m = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

const BASE: OnboardingInput = {
  business_name: 'Anu Photography',
  legal_type: 'PROPRIETORSHIP',
  category_ids: [CAT_PHOTO],
  city_id: CITY,
  address: { line1: '12 MG Road, Kochi', postal_code: '682016' },
  working_hours: { mon: { open: '09:00', close: '18:00' }, tue: { open: '09:00', close: '18:00' }, wed: null, thu: null, fri: null, sat: null, sun: null },
  bank: { holder_name: 'Anu V', account_no: '123456789012', account_no_confirm: '123456789012', ifsc: 'HDFC0001234' },
  pan: 'ABCDE1234F',
  aadhaar_last4: '4321',
  documents: [
    { doc_type: 'ID_PROOF', media_id: m(1) },
    { doc_type: 'PAN', media_id: m(2) },
    { doc_type: 'BANK_PROOF', media_id: m(3) },
  ],
};

function setup(opts: { owned?: number; notReady?: string[] } = {}) {
  const created: any[] = [];
  const logs: any[] = [];
  const prisma: any = {
    vendor: {
      count: async () => opts.owned ?? 0,
      create: async ({ data }: any) => (created.push(data), { id: 'v-new', slug: data.slug, status: data.status }),
    },
    category: {
      findMany: async ({ where }: any) =>
        [
          { id: CAT_PHOTO, requiredDocTypes: [] },
          { id: CAT_CATERING, requiredDocTypes: ['FSSAI'] },
        ].filter((c) => where.id.in.includes(c.id)),
    },
    outboxEvent: { create: async ({ data }: any) => (logs.push(data), data) },
    $executeRaw: async () => 1,
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  const crypto: any = { encrypt: (v: string) => Buffer.from(`enc:${v}`) };
  const media: any = {
    requireReady: async (id: string) => {
      if (opts.notReady?.includes(id)) throw Object.assign(new Error('Upload not confirmed yet'), { code: 'BUSINESS_RULE' });
      return { id, storageKey: `kyc/${id}.jpg`, mime: 'image/jpeg', sizeBytes: 1024n, sha256: 'a'.repeat(64) };
    },
  };
  const audit: any = { record: async () => undefined };
  const svc = new VendorsService(prisma, crypto, {} as any, media, audit);
  return { svc, created, logs };
}

describe('VendorsService.onboard', () => {
  it('creates vendor, bank account and documents and ends PENDING (under verification)', async () => {
    const { svc, created, logs } = setup();
    const res = await svc.onboard(USER, BASE);
    expect(res).toMatchObject({ vendor_id: 'v-new', status: 'PENDING' });
    const v = created[0];
    expect(v).toMatchObject({ ownerUserId: 'u1', businessName: 'Anu Photography', status: 'PENDING', cityId: CITY, panLast4: '234F', aadhaarLast4: '4321' });
    expect(v.workingHours.mon).toEqual({ open: '09:00', close: '18:00' });
    expect(v.bankAccounts.create).toMatchObject({ holderName: 'Anu V', accountLast4: '9012', ifsc: 'HDFC0001234', isPrimary: true });
    expect(v.documents.create.map((d: any) => d.docType).sort()).toEqual(['BANK_PROOF', 'ID_PROOF', 'PAN']);
    expect(v.staff.create).toMatchObject({ userId: 'u1', role: 'OWNER', status: 'ACTIVE' });
    expect(v.verificationLogs.create).toEqual(expect.arrayContaining([expect.objectContaining({ fromStatus: 'DRAFT', toStatus: 'PENDING' })]));
    expect(logs.some((l) => l.eventType === 'vendor.submitted')).toBe(true);
  });

  it('rejects mismatched account numbers and creates nothing', async () => {
    const { svc, created } = setup();
    await expect(svc.onboard(USER, { ...BASE, bank: { ...BASE.bank, account_no_confirm: '999999999999' } })).rejects.toMatchObject({
      details: [{ field: 'bank.account_no_confirm', issue: 'mismatch' }],
    });
    expect(created).toHaveLength(0);
  });

  it('rejects a GSTIN that does not belong to the PAN', async () => {
    const { svc, created } = setup();
    await expect(svc.onboard(USER, { ...BASE, gstin: '27AAPFU0939F1ZV' })).rejects.toMatchObject({ details: [{ field: 'gstin', issue: 'pan_mismatch' }] });
    expect(created).toHaveLength(0);
  });

  it('requires a GST certificate once a GSTIN is given', async () => {
    const { svc } = setup();
    await expect(svc.onboard(USER, { ...BASE, pan: 'AAPFU0939F', gstin: '27AAPFU0939F1ZV' })).rejects.toMatchObject({
      details: expect.arrayContaining([{ field: 'documents.GST_CERT', issue: 'required' }]),
    });
  });

  it('requires FSSAI number and document for categories that need it', async () => {
    const { svc } = setup();
    const err = await svc.onboard(USER, { ...BASE, category_ids: [CAT_CATERING] }).catch((e) => e);
    expect(err.details.map((d: any) => d.field)).toEqual(expect.arrayContaining(['fssai_no', 'documents.FSSAI']));
  });

  it('refuses a second onboarding when the user already owns a business', async () => {
    const { svc, created } = setup({ owned: 1 });
    await expect(svc.onboard(USER, BASE)).rejects.toMatchObject({ code: 'ALREADY_ONBOARDED', status: 409 });
    expect(created).toHaveLength(0);
  });

  it('creates nothing when a document upload is not confirmed', async () => {
    const { svc, created } = setup({ notReady: [m(2)] });
    await expect(svc.onboard(USER, BASE)).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    expect(created).toHaveLength(0);
  });
});

describe('VendorOnboardingDto', () => {
  const body = { ...BASE, documents: BASE.documents };
  const errorsFor = async (patch: object) => {
    const errs = await validate(plainToInstance(VendorOnboardingDto, { ...body, ...patch }));
    return errs.map((e) => e.property);
  };

  it('accepts a valid body', async () => {
    expect(await errorsFor({})).toEqual([]);
  });

  it('never accepts a full 12-digit Aadhaar number', async () => {
    expect(await errorsFor({ aadhaar_last4: '123456789012' })).toContain('aadhaar_last4');
  });

  it('rejects closing time before opening time', async () => {
    expect(await errorsFor({ working_hours: { ...BASE.working_hours, mon: { open: '18:00', close: '09:00' } } })).toContain('working_hours');
  });
});
