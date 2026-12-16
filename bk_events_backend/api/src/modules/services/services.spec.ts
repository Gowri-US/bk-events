import { formatInr, money } from '../../common/business-defaults.js';
import { AdminServicesService } from './admin-services.service.js';
import { nextServiceStatus, refundPctFor, validateTiers } from './service-rules.js';
import { VendorServicesService } from './vendor-services.service.js';

const VENDOR = { userId: 'u1', app: 'VENDOR' as const, roles: ['CUSTOMER'], sessionId: 's' };
const ADMIN = { userId: 'a1', app: 'ADMIN' as const, roles: ['OPERATIONS_ADMIN'], sessionId: 's' };
const audit = { record: vi.fn() } as any;

describe('service status machine', () => {
  it('runs draft → review → published ↔ inactive', () => {
    expect(nextServiceStatus('DRAFT', 'SUBMIT')).toBe('PENDING_REVIEW');
    expect(nextServiceStatus('PENDING_REVIEW', 'APPROVE')).toBe('PUBLISHED');
    expect(nextServiceStatus('PUBLISHED', 'DEACTIVATE')).toBe('INACTIVE');
    expect(nextServiceStatus('INACTIVE', 'ACTIVATE')).toBe('PUBLISHED');
    expect(nextServiceStatus('REJECTED', 'SUBMIT')).toBe('PENDING_REVIEW');
    expect(nextServiceStatus('PENDING_REVIEW', 'WITHDRAW')).toBe('DRAFT');
  });

  it('blocks illegal moves and makes REMOVED terminal', () => {
    expect(() => nextServiceStatus('DRAFT', 'APPROVE')).toThrow(expect.objectContaining({ code: 'INVALID_STATE_TRANSITION' }));
    expect(() => nextServiceStatus('REMOVED', 'SUBMIT')).toThrow();
    expect(() => nextServiceStatus('REMOVED', 'ACTIVATE')).toThrow();
  });
});

describe('cancellation tiers', () => {
  it('sorts and accepts a valid policy', () => {
    expect(validateTiers([{ min_days: 0, refund_pct: 0 }, { min_days: 30, refund_pct: 75 }, { min_days: 7, refund_pct: 25 }]).map((t) => t.min_days)).toEqual([30, 7, 0]);
  });

  it('rejects refunds that grow closer to the event, gaps and duplicates', () => {
    expect(() => validateTiers([{ min_days: 30, refund_pct: 25 }, { min_days: 0, refund_pct: 50 }])).toThrow(expect.objectContaining({ code: 'BUSINESS_RULE' }));
    expect(() => validateTiers([{ min_days: 30, refund_pct: 75 }])).toThrow();
    expect(() => validateTiers([{ min_days: 7, refund_pct: 50 }, { min_days: 7, refund_pct: 25 }, { min_days: 0, refund_pct: 0 }])).toThrow();
  });

  it('picks the refund % for a cancellation date (docs/01 §4.5: 45 days → 75%)', () => {
    const tiers = [{ min_days: 30, refund_pct: 75 }, { min_days: 7, refund_pct: 25 }, { min_days: 0, refund_pct: 0 }];
    expect(refundPctFor(tiers, 45)).toBe(75);
    expect(refundPctFor(tiers, 30)).toBe(75);
    expect(refundPctFor(tiers, 29)).toBe(25);
    expect(refundPctFor(tiers, 2)).toBe(0);
  });
});

describe('money', () => {
  it('formats paise in Indian grouping', () => {
    expect(money(12000000n)).toEqual({ amount_minor: 12000000, currency: 'INR', formatted: '₹1,20,000' });
    expect(formatInr(3540050)).toBe('₹35,400.50');
    expect(money(null)).toBeNull();
  });
});

describe('VendorServicesService', () => {
  function setup(service: any, extra: any = {}) {
    const prisma: any = {
      service: { findFirst: vi.fn(async () => service), findUniqueOrThrow: vi.fn(async () => service), update: vi.fn() },
      booking: { count: vi.fn(async () => extra.bookings ?? 0) },
      vendorCategory: { findFirst: vi.fn(async () => extra.vendorCategory ?? null), findUnique: vi.fn(async () => extra.vendorCategory ?? null) },
      $queryRaw: vi.fn(async () => [{ has: extra.hasLocation ?? false }]),
    };
    const schemas = { validate: vi.fn(async () => {}) } as any;
    return { svc: new VendorServicesService(prisma, schemas, {} as any, audit), prisma, schemas };
  }

  it('only lets vendors list in categories they registered for', async () => {
    const { svc } = setup(null);
    await expect(
      svc.create(VENDOR, { vendorId: 'v1', role: 'OWNER', status: 'APPROVED' }, { category_id: 'c1', title: { en: 'Hall' }, city_id: 'x' }),
    ).rejects.toMatchObject({ details: [{ field: 'category_id', issue: 'not_registered' }] });
  });

  it('hides other vendors’ listings as 404', async () => {
    const { svc } = setup(null);
    await expect(svc.get({ vendorId: 'v1', role: 'OWNER', status: 'ACTIVE' }, 's1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('locks editing while under review', async () => {
    const { svc } = setup({ id: 's1', status: 'PENDING_REVIEW' });
    await expect(svc.editable({ vendorId: 'v1', role: 'OWNER', status: 'ACTIVE' }, 's1')).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
  });

  it('refuses deleting a listing with bookings', async () => {
    const { svc } = setup({ id: 's1', status: 'PUBLISHED' }, { bookings: 2 });
    await expect(svc.remove(VENDOR, { vendorId: 'v1', role: 'OWNER', status: 'ACTIVE' }, 's1')).rejects.toMatchObject({ code: 'IN_USE' });
  });

  it('lists every submission blocker', async () => {
    const { svc } = setup({ id: 's1', categoryId: 'c1', status: 'DRAFT', description: null, cancellationPolicyId: null, attributes: {}, media: [{ id: 'm' }], packages: [] });
    const issues = await svc.submitIssues({ vendorId: 'v1', role: 'OWNER', status: 'PENDING' }, 's1');
    expect(issues.map((i) => i.field)).toEqual(
      expect.arrayContaining(['vendor', 'category_id', 'description', 'location', 'cancellation_policy_id', 'media', 'packages']),
    );
  });

  it('is ready when everything is in place', async () => {
    const { svc } = setup(
      { id: 's1', categoryId: 'c1', description: { en: 'Big hall' }, cancellationPolicyId: 'p', attributes: {}, media: [{}, {}, {}], packages: [{ id: 'p1', attributes: {} }], category: { bookingModel: 'SLOT' }, _count: { resources: 1 } },
      { vendorCategory: { status: 'APPROVED' }, hasLocation: true },
    );
    expect(await svc.submitIssues({ vendorId: 'v1', role: 'OWNER', status: 'ACTIVE' }, 's1')).toEqual([]);
  });
});

describe('AdminServicesService.moderate', () => {
  function setup(status: string) {
    const tx: any = { service: { updateMany: vi.fn(async () => ({ count: 1 })) }, outboxEvent: { create: vi.fn() }, auditLog: { create: vi.fn() } };
    const prisma: any = { service: { findFirst: vi.fn(async () => ({ status, vendorId: 'v1', publishedAt: null })) }, $transaction: (fn: any) => fn(tx) };
    const vendors = { refreshActivation: vi.fn() } as any;
    return { svc: new AdminServicesService(prisma, audit, vendors, {} as any), tx, vendors };
  }

  it('approving publishes and tries to activate the vendor', async () => {
    const { svc, tx, vendors } = setup('PENDING_REVIEW');
    await expect(svc.moderate(ADMIN, 's1', 'APPROVE')).resolves.toEqual({ status: 'PUBLISHED' });
    expect(tx.service.updateMany.mock.calls[0][0].data.publishedAt).toBeInstanceOf(Date);
    expect(vendors.refreshActivation).toHaveBeenCalledWith('v1');
  });

  it('reject/hide/remove need a reason', async () => {
    await expect(setup('PENDING_REVIEW').svc.moderate(ADMIN, 's1', 'REJECT')).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(setup('PUBLISHED').svc.moderate(ADMIN, 's1', 'HIDE', 'Misleading photos')).resolves.toEqual({ status: 'INACTIVE' });
  });
});

describe('AdminServicesService.detail', () => {
  it('loads any listing unscoped and adds vendor, resources and moderation trail', async () => {
    const load = vi.fn(async (where: unknown) => ({ id: 's1', status: 'PENDING_REVIEW', where }));
    const prisma: any = {
      service: { findUniqueOrThrow: vi.fn(async () => ({ isFeatured: false, featuredUntil: null, createdAt: new Date(), updatedAt: new Date(), ratingAvg: 0, ratingCount: 0, vendor: { id: 'v1', businessName: 'Lotus', status: 'ACTIVE', gstin: null }, _count: { bookings: 2 } })) },
      serviceResource: { findMany: vi.fn(async () => [{ qtyPerBooking: 1, isPool: false, resource: { id: 'r1', name: 'Main hall', resourceType: 'HALL', capacityMode: 'EXCLUSIVE', seatingCapacity: 500 } }]) },
      auditLog: { findMany: vi.fn(async () => [{ action: 'service.reject', actorType: 'ADMIN', after: { status: 'REJECTED', reason: 'Blurry photos' }, createdAt: new Date() }]) },
    };
    const svc = new AdminServicesService(prisma, audit, {} as any, { load } as any);
    const d = await svc.detail('s1');
    expect(load).toHaveBeenCalledWith({ id: 's1' });
    expect(d).toMatchObject({ vendor: { name: 'Lotus', gst_registered: false }, bookings: 2, resources: [{ name: 'Main hall', seating: 500 }], history: [{ action: 'reject', reason: 'Blurry photos' }] });
  });
});
