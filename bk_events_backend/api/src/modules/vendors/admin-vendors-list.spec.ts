import { AdminVendorsService } from './admin-vendors.service.js';

function capture() {
  const calls: any[] = [];
  const prisma: any = {
    vendor: {
      count: async (args: any) => (calls.push(args.where), 0),
      findMany: async () => [],
    },
  };
  return { svc: new AdminVendorsService(prisma, {} as any, {} as any, {} as any), calls };
}

describe('AdminVendorsService.list tabs', () => {
  it('main tab hides unfinished DRAFT sign-ups along with blocked, rejected and deleted vendors', async () => {
    const { svc, calls } = capture();
    await svc.list({ tab: 'main', page: 1, page_size: 20 });
    expect(calls[0].status.notIn).toEqual(expect.arrayContaining(['DRAFT', 'SUSPENDED', 'REJECTED', 'DEACTIVATED']));
  });
});
