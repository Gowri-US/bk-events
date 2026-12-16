import { testEnv } from '../auth/testing/fakes.js';
import { financialYear, formatNumber, splitGst, stateCode, stateOfGstin } from './gst.js';
import { InvoicesService, line, summarise, type InvoiceDoc } from './invoices.service.js';
import { renderInvoicePdf, renderReceiptPdf } from './pdf.js';

const env = testEnv({ PLATFORM_GSTIN: '32AAACB1234C1Z5' });

describe('GST helpers', () => {
  it('financial year runs April to March (IST)', () => {
    expect(financialYear(new Date('2026-11-12T00:00:00Z'))).toBe('26-27');
    expect(financialYear(new Date('2027-03-31T19:00:00Z'))).toBe('27-28'); // 00:30 on 1 Apr 2027 IST
    expect(financialYear(new Date('2027-03-31T12:00:00Z'))).toBe('26-27');
  });

  it('splits intra-state into CGST+SGST (odd paisa to SGST), inter-state into IGST', () => {
    expect(splitGst(2_160_001n, '32', '32')).toEqual({ cgst: 1_080_000n, sgst: 1_080_001n, igst: 0n });
    expect(splitGst(2_160_000n, '33', '32')).toEqual({ cgst: 0n, sgst: 0n, igst: 2_160_000n });
  });

  it('numbers fit the 16-character GST limit', () => {
    expect(formatNumber('F', '26-27', 42n)).toBe('F/26-27/00000042');
    expect(formatNumber('CN', '26-27', 7n)).toBe('CN/26-27/0000007');
    expect(formatNumber('S', '26-27', 1n)).toHaveLength(16);
  });

  it('state codes', () => {
    expect(stateCode('Kerala', '00')).toBe('32');
    expect(stateCode('Atlantis', '32')).toBe('32');
    expect(stateOfGstin('33ABCDE1234F1Z5')).toBe('33');
  });
});

describe('InvoicesService', () => {
  function setup(opts: { vendorGstin?: string | null; vendorCityState?: string; existing?: Record<string, unknown> | null } = {}) {
    const created: any[] = [];
    let seq = 0n;
    const tx: any = {
      $queryRaw: vi.fn(async () => [{ last: ++seq }]),
      invoice: {
        count: vi.fn(async () => 0),
        create: vi.fn(async ({ data }: any) => (created.push(data), { id: `i${created.length}`, ...data })),
        findFirst: vi.fn(async () => opts.existing ?? null),
      },
      booking: {
        findUniqueOrThrow: vi.fn(async () => ({
          code: 'BKE-2026-000001', customerId: 'cu', vendorId: 'v1', discountMinor: 500_000n, serviceAddress: { line1: 'Lotus Hall', city: 'Thiruvananthapuram' },
          customer: { fullName: 'Anu Thomas' },
          vendor: { businessName: 'Lotus Events', gstin: opts.vendorGstin === undefined ? '32AAPFU0939F1ZV' : opts.vendorGstin, address: null, city: { state: opts.vendorCityState ?? 'Kerala' } },
          service: { city: { state: 'Kerala' } },
        })),
      },
      bookingItem: {
        findMany: vi.fn(async () => [{ name: 'Evening slot', sacCode: '997212', qty: 1, amountMinor: 12_000_000n, taxRateBps: 1800, taxMinor: 2_160_000n }]),
        findFirst: vi.fn(async () => ({ amountMinor: 19_900n, taxMinor: 3_582n, taxRateBps: 1800, sacCode: '998599' })),
      },
    };
    return { svc: new InvoicesService({} as any, {} as any, env), tx, created };
  }

  it('service invoice on the vendor’s behalf: CGST+SGST in Kerala, coupon note, vendor series', async () => {
    const { svc, tx, created } = setup();
    await svc.issueServiceInTx(tx, 'b1');
    const inv = created[0];
    expect(inv).toMatchObject({ issuer: 'v1', kind: 'SERVICE_ON_BEHALF', number: expect.stringMatching(/^S\/\d\d-\d\d\/0+1$/) });
    expect(inv.totals).toMatchObject({ title: 'Tax Invoice', taxable_minor: 12_000_000, cgst_minor: 1_080_000, sgst_minor: 1_080_000, igst_minor: 0, total_minor: 14_160_000, issued_on_behalf: true });
    expect(inv.totals.notes.join(' ')).toMatch(/discount of ₹5,000 was funded by/);
    expect(tx.$queryRaw.mock.calls[0][1]).toMatch(/^v1:S:\d\d-\d\d$/); // per-vendor gapless series
  });

  it('unregistered vendor gets a Bill of Supply without tax; out-of-state vendor charges IGST', async () => {
    const unreg = setup({ vendorGstin: null });
    await unreg.svc.issueServiceInTx(unreg.tx, 'b1');
    expect(unreg.created[0].totals).toMatchObject({ title: 'Bill of Supply', total_minor: 12_000_000, cgst_minor: 0, igst_minor: 0 });
    const tn = setup({ vendorGstin: '33ABCDE1234F1Z5' });
    await tn.svc.issueServiceInTx(tn.tx, 'b1');
    expect(tn.created[0].totals).toMatchObject({ igst_minor: 2_160_000, cgst_minor: 0 });
  });

  it('platform fee invoice from the FEE line, platform series', async () => {
    const { svc, tx, created } = setup();
    await svc.issuePlatformFeeInTx(tx, 'b1');
    expect(created[0]).toMatchObject({ issuer: 'PLATFORM', kind: 'PLATFORM_FEE', number: expect.stringMatching(/^F\//) });
    expect(created[0].totals).toMatchObject({ seller: { gstin: '32AAACB1234C1Z5' }, taxable_minor: 19_900, cgst_minor: 1_791, sgst_minor: 1_791, total_minor: 23_482 });
  });

  it('credit note reverses tax pro-rata against the original', async () => {
    const original = summarise({
      title: 'Tax Invoice', seller: { name: 'Lotus Events', state_code: '32' }, buyer: { name: 'Anu' }, place_of_supply: '32', booking_code: 'BKE-1', issued_on_behalf: true,
      lines: [line('Evening slot', '997212', 1, 12_000_000n, 1800, 2_160_000n, '32', '32')],
    });
    const { svc, tx, created } = setup({ existing: { id: 'orig', issuer: 'v1', number: 'S/26-27/0000001', issuedAt: new Date('2026-12-21'), customerId: 'cu', vendorId: 'v1', totals: original } });
    await svc.creditNoteInTx(tx, 'b1', 'SERVICE_ON_BEHALF', 1_416_000n, 'dispute');
    expect(created[0]).toMatchObject({ kind: 'CREDIT_NOTE', issuer: 'v1', originalId: 'orig', number: expect.stringMatching(/^CN\//) });
    expect(created[0].totals).toMatchObject({ title: 'Credit Note', taxable_minor: 1_200_000, cgst_minor: 108_000, sgst_minor: 108_000, total_minor: 1_416_000 });
    expect(created[0].totals.references[0]).toMatch(/S\/26-27\/0000001/);
  });

  it('download scope: customers never see commission invoices, vendors never see fee invoices', async () => {
    const prisma: any = { invoice: { findUnique: vi.fn(async () => ({ id: 'i1', number: 'F/26-27/00000001', kind: 'PLATFORM_FEE', customerId: 'cu', vendorId: 'v1', pdfKey: 'k' })) } };
    const svc = new InvoicesService(prisma, { presignGet: async () => 'https://signed' } as any, env);
    await expect(svc.pdfUrl('i1', { customerId: 'cu' })).resolves.toMatchObject({ url: 'https://signed' });
    await expect(svc.pdfUrl('i1', { vendorId: 'v1' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(svc.pdfUrl('i1', { customerId: 'other' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('PDF rendering', () => {
  it('renders a valid invoice and receipt', async () => {
    const doc: InvoiceDoc = summarise({
      title: 'Tax Invoice', seller: { name: 'Lotus Events', gstin: '32AAPFU0939F1ZV', state_code: '32' }, buyer: { name: 'Anu Thomas' }, place_of_supply: '32',
      booking_code: 'BKE-2026-000001', lines: [line('Evening slot (15:00-23:00)', '997212', 1, 12_000_000n, 1800, 2_160_000n, '32', '32')], notes: ['Issued on behalf.'],
    });
    const pdf = await renderInvoicePdf('S/26-27/0000001', new Date('2026-12-21T10:00:00Z'), doc);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
    const receipt = await renderReceiptPdf({ receiptNo: 'R-1', date: new Date(), payer: 'Anu', bookingCode: 'BKE-1', description: 'advance', amountMinor: 3_563_482, method: 'Online (upi)', reference: 'pay_1', issuer: 'BK Events' });
    expect(receipt.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('InvoicesService.listForAdmin', () => {
  it('filters by IST month/kind/number and summarises tax from the frozen doc', async () => {
    const doc = summarise({ title: 'Tax Invoice', seller: { name: 'Lotus Events', state_code: '32' }, buyer: { name: 'Anu' }, place_of_supply: '32', booking_code: 'BKE-1', lines: [line('Slot', '997212', 1, 10_000n, 1800, 1_800n, '32', '32')] });
    const findMany = vi.fn(async () => [{ id: 'i1', number: 'S/26-27/0000001', kind: 'SERVICE_ON_BEHALF', issuer: 'v1', issuedAt: new Date(), bookingId: 'b1', vendorId: 'v1', originalId: null, totals: doc }]);
    const prisma: any = { invoice: { count: vi.fn(async () => 1), findMany } };
    const svc = new InvoicesService(prisma, {} as any, env);
    const r = await svc.listForAdmin({ kind: 'SERVICE_ON_BEHALF', month: '2026-11', number: 's/26', page: 1, page_size: 50 });
    const where = (findMany.mock.calls[0] as any)[0].where;
    expect(where.issuedAt.gte.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(where.issuedAt.lt.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(where.number).toEqual({ contains: 'S/26' });
    expect(r.data[0]).toMatchObject({ seller: 'Lotus Events', buyer: 'Anu', booking_code: 'BKE-1', taxable: { amount_minor: 10_000 }, tax: { amount_minor: 1_800 }, total: { amount_minor: 11_800 } });
  });
});

describe('istMonthRange', () => {
  it('covers exactly one IST calendar month, incl. December and 30-day months', async () => {
    const { istMonthRange } = await import('../../common/business-defaults.js');
    expect(istMonthRange('2026-11')).toEqual({ from: new Date('2026-10-31T18:30:00Z'), to: new Date('2026-11-30T18:30:00Z') });
    expect(istMonthRange('2026-12').to).toEqual(new Date('2026-12-31T18:30:00Z'));
    expect(istMonthRange('2027-02').to).toEqual(new Date('2027-02-28T18:30:00Z'));
  });
});
