import { AdminCategoriesService } from './admin-categories.service.js';

const ADMIN = { userId: 'a1', app: 'ADMIN' as const, roles: ['CONTENT_MANAGER'], sessionId: 's' };
const ROOT = { id: 'root', parentId: null, bookingModel: 'SLOT', isActive: true, slug: 'venues' };
const SUB = { id: 'sub', parentId: 'root', bookingModel: 'SLOT', isActive: true, slug: 'auditoriums' };

function setup(opts: { services?: number; published?: number; children?: number; attrs?: any[] } = {}) {
  const cats: Record<string, any> = { root: ROOT, sub: SUB };
  const prisma: any = {
    category: {
      findFirst: vi.fn(async ({ where }: any) => cats[where.id] ?? null),
      findMany: vi.fn(async () => [{ id: 'sub' }]),
      count: vi.fn(async () => opts.children ?? 0),
      create: vi.fn(async ({ data }: any) => ({ id: 'new', ...data })),
      update: vi.fn(async ({ where, data }: any) => ({ ...cats[where.id], ...data })),
    },
    service: {
      count: vi.fn(async ({ where }: any) => (where.status === 'PUBLISHED' ? opts.published ?? 0 : opts.services ?? 0)),
    },
    categoryAttribute: {
      findFirst: vi.fn(async ({ where }: any) =>
        where.id ? (opts.attrs ?? []).find((a) => a.id === where.id) ?? null : (opts.attrs ?? []).find((a) => a.key === where.key) ?? null,
      ),
      create: vi.fn(async ({ data }: any) => ({ id: 'attr', ...data })),
      update: vi.fn(async ({ data }: any) => data),
    },
  };
  const schemas = { invalidate: vi.fn() } as any;
  const audit = { record: vi.fn() } as any;
  return { svc: new AdminCategoriesService(prisma, schemas, audit), prisma, schemas, audit };
}

describe('AdminCategoriesService', () => {
  it('allows only two levels', async () => {
    const { svc } = setup();
    await expect(
      svc.create(ADMIN, { parent_id: 'sub', slug: 'x', name: { en: 'X' }, booking_model: 'SLOT', allowed_price_models: ['FLAT'] }),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
  });

  it('creates and audits a category', async () => {
    const { svc, audit } = setup();
    await svc.create(ADMIN, { parent_id: 'root', slug: 'banquet-halls', name: { en: 'Banquet halls' }, booking_model: 'SLOT', allowed_price_models: ['FLAT'] });
    expect(audit.record).toHaveBeenCalledWith(ADMIN, 'category.create', 'category', 'new', expect.anything());
  });

  it('needs the booking_model permission and no services to change the booking model', async () => {
    await expect(setup().svc.update(ADMIN, 'sub', { booking_model: 'TEAM' }, false)).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(setup({ services: 3 }).svc.update(ADMIN, 'sub', { booking_model: 'TEAM' }, true)).rejects.toMatchObject({ code: 'IN_USE', status: 409 });
    await expect(setup().svc.update(ADMIN, 'sub', { booking_model: 'TEAM' }, true)).resolves.toMatchObject({ bookingModel: 'TEAM' });
  });

  it('blocks deactivation while published services exist', async () => {
    await expect(setup({ published: 2 }).svc.update(ADMIN, 'root', { is_active: false }, false)).rejects.toMatchObject({ code: 'IN_USE' });
    await expect(setup().svc.update(ADMIN, 'root', { is_active: false }, false)).resolves.toMatchObject({ isActive: false });
  });

  it('blocks deleting a category with services or children', async () => {
    await expect(setup({ children: 1 }).svc.remove(ADMIN, 'root')).rejects.toMatchObject({ code: 'IN_USE' });
  });

  it('validates attribute options by type', async () => {
    const { svc } = setup();
    const base = { key: 'hall_type', label: { en: 'Hall type' }, applies_to: 'SERVICE' as const };
    await expect(svc.createAttribute(ADMIN, 'sub', { ...base, data_type: 'SELECT' })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(
      svc.createAttribute(ADMIN, 'sub', { ...base, data_type: 'NUMBER', options: [{ value: 'a', label: { en: 'A' } }] }),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(
      svc.createAttribute(ADMIN, 'sub', { ...base, data_type: 'SELECT', options: [{ value: 'a', label: { en: 'A' } }, { value: 'a', label: { en: 'A2' } }] }),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
  });

  it('rejects a key already used in the category family and invalidates schemas on success', async () => {
    const clash = setup({ attrs: [{ id: 'x', key: 'ac' }] });
    await expect(
      clash.svc.createAttribute(ADMIN, 'sub', { key: 'ac', label: { en: 'AC' }, data_type: 'BOOLEAN', applies_to: 'SERVICE' }),
    ).rejects.toMatchObject({ code: 'IN_USE' });

    const ok = setup();
    await ok.svc.createAttribute(ADMIN, 'sub', { key: 'ac', label: { en: 'AC' }, data_type: 'BOOLEAN', applies_to: 'SERVICE' });
    expect(ok.schemas.invalidate).toHaveBeenCalled();
  });

  it('only lets SELECT options grow', async () => {
    const existing = {
      id: 'a1',
      key: 'hall_type',
      dataType: 'SELECT',
      options: [{ value: 'indoor', label: { en: 'Indoor' } }, { value: 'open_air', label: { en: 'Open air' } }],
    };
    const { svc } = setup({ attrs: [existing] });
    await expect(
      svc.updateAttribute(ADMIN, 'sub', 'a1', { options: [{ value: 'indoor', label: { en: 'Indoor' } }] }),
    ).rejects.toMatchObject({ code: 'IN_USE' });
    await expect(
      svc.updateAttribute(ADMIN, 'sub', 'a1', {
        options: [...existing.options, { value: 'rooftop', label: { en: 'Rooftop', ml: 'മേൽക്കൂര' } }],
      }),
    ).resolves.toBeTruthy();
  });

  it('validates capacity ranges', async () => {
    await expect(setup().svc.createRange(ADMIN, 'root', { label: { en: '100–50' }, min_guests: 100, max_guests: 50 })).rejects.toMatchObject({
      code: 'BUSINESS_RULE',
    });
  });
});
