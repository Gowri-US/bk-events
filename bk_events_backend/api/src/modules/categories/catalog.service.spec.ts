import { CatalogService } from './catalog.service.js';

describe('CatalogService.tree', () => {
  it('tells clients which KYC documents a category requires (vendor sign-up shows FSSAI only when needed)', async () => {
    const prisma: any = {
      category: {
        findMany: async () => [
          { id: 'c1', parentId: null, slug: 'catering', name: { en: 'Catering' }, description: null, iconUrl: null, imageUrl: null, bookingModel: 'CAPACITY', instantBookAllowed: false, requiredDocTypes: ['FSSAI'] },
          { id: 'c2', parentId: null, slug: 'photography', name: { en: 'Photography' }, description: null, iconUrl: null, imageUrl: null, bookingModel: 'TEAM', instantBookAllowed: true, requiredDocTypes: [] },
        ],
      },
    };
    const tree = await new CatalogService(prisma, {} as any).tree('en');
    expect(tree.find((c) => c.slug === 'catering')?.required_doc_types).toEqual(['FSSAI']);
    expect(tree.find((c) => c.slug === 'photography')?.required_doc_types).toEqual([]);
  });
});
