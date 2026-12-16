/**
 * OPT-IN demo bookings for local testing — never run in production.
 *   npm run db:seed:demo-activity      (after `npm run db:seed:demo`; needs a build: `npm run build` or a running `start:dev`)
 *
 * Drives the REAL booking engine (quotes → bookings → vendor accept/reject → customer cancel), so every row,
 * hold, ledger entry and invoice is exactly what the apps would produce. Razorpay is not configured locally, so
 * "paid" bookings are captured through PaymentsService.markCaptured — the same code the Razorpay webhook calls —
 * with gateway ids prefixed `demo_`. Idempotent: does nothing if demo bookings already exist.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../infra/prisma/prisma.service.js';
import type { AuthUser } from '../modules/auth/auth.types.js';
import { BookingEngineService } from '../modules/bookings/booking-engine.service.js';
import { QuotesService } from '../modules/bookings/quotes.service.js';
import { PaymentsService } from '../modules/payments/payments.service.js';
import type { VendorContext } from '../modules/vendors/vendor-access.js';

const TAG = 'Demo booking';
const DAY = 86_400_000;
/** IST calendar date `n` days from today. */
const ymd = (n: number) => new Date(Date.now() + 5.5 * 3_600_000 + n * DAY).toISOString().slice(0, 10);
/** IST wall time on day `n` as a UTC ISO instant. */
const at = (n: number, hm: string) => new Date(`${ymd(n)}T${hm}:00+05:30`).toISOString();

type Plan = {
  customer: string; // phone
  service: string; // slug
  pkg: number; // package index
  when: { days: number; slot?: string; from?: string; to?: string };
  guests?: number;
  then: Array<'accept' | 'reject' | 'pay' | 'cancel'>;
};

const PLANS: Plan[] = [
  { customer: '+919000000101', service: 'demo-lakeview-convention-centre', pkg: 0, when: { days: 14, slot: '16:00-22:00' }, guests: 300, then: [] },
  { customer: '+919000000102', service: 'demo-backwater-pavilion-hall', pkg: 1, when: { days: 20, slot: '09:00-15:00' }, guests: 150, then: ['accept'] },
  { customer: '+919000000103', service: 'demo-lakeview-convention-centre', pkg: 1, when: { days: 21, slot: '08:00-14:00' }, guests: 400, then: ['accept', 'pay'] },
  { customer: '+919000000104', service: 'demo-golden-frames-photography', pkg: 1, when: { days: 10, from: '08:00', to: '18:00' }, then: ['pay'] },
  { customer: '+919000000105', service: 'demo-candid-clicks-photography', pkg: 0, when: { days: 25, from: '16:00', to: '19:00' }, then: ['pay'] },
  { customer: '+919000000106', service: 'demo-backwater-pavilion-hall', pkg: 0, when: { days: 30, slot: '17:00-23:00' }, guests: 120, then: ['reject'] },
  { customer: '+919000000107', service: 'demo-lakeview-convention-centre', pkg: 0, when: { days: 35, slot: '16:00-22:00' }, guests: 250, then: ['cancel'] },
  { customer: '+919000000108', service: 'demo-golden-frames-photography', pkg: 0, when: { days: 40, from: '10:00', to: '14:00' }, then: ['cancel'] },
  { customer: '+919000000101', service: 'demo-candid-clicks-photography', pkg: 1, when: { days: 45, from: '09:00', to: '17:00' }, then: ['pay'] },
  { customer: '+919000000104', service: 'demo-backwater-pavilion-hall', pkg: 0, when: { days: 50, slot: '17:00-23:00' }, guests: 90, then: [] },
];

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to create demo bookings with NODE_ENV=production');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    const quotes = app.get(QuotesService);
    const engine = app.get(BookingEngineService);
    const payments = app.get(PaymentsService);

    if ((await prisma.booking.count({ where: { customerNotes: { startsWith: TAG } } })) > 0) {
      console.log('Demo bookings already exist — nothing to do.');
      return;
    }

    let ok = 0;
    for (const [i, p] of PLANS.entries()) {
      const label = `#${i + 1} ${p.service} for ${p.customer}`;
      try {
        const customer = await prisma.user.findFirst({ where: { phone: p.customer, deletedAt: null }, select: { id: true } });
        const svc = await prisma.service.findUnique({
          where: { slug: p.service },
          select: { id: true, vendorId: true, vendor: { select: { ownerUserId: true, status: true } }, packages: { where: { isActive: true, deletedAt: null }, orderBy: { sort: 'asc' }, select: { id: true } } },
        });
        if (!customer || !svc) throw new Error('run `npm run db:seed:demo` first');
        const asCustomer: AuthUser = { userId: customer.id, app: 'CUSTOMER', roles: ['CUSTOMER'], sessionId: randomUUID() };
        const asVendor: AuthUser = { userId: svc.vendor.ownerUserId, app: 'VENDOR', roles: ['CUSTOMER'], sessionId: randomUUID() };
        const ctx: VendorContext = { vendorId: svc.vendorId, role: 'OWNER', status: svc.vendor.status };

        const q = await quotes.create(customer.id, {
          service_id: svc.id,
          package_id: svc.packages[p.pkg]?.id,
          ...(p.when.slot ? { date: ymd(p.when.days), slot: p.when.slot } : { start_at: at(p.when.days, p.when.from!), end_at: at(p.when.days, p.when.to!) }),
          guests: p.guests,
        });
        const b = await engine.create(asCustomer, { quote_id: (q as { quote_id: string }).quote_id, customer_notes: `${TAG} — created by db:seed:demo-activity` });
        const bookingId = (b as { id: string }).id;

        for (const step of p.then) {
          if (step === 'accept') await engine.accept(asVendor, ctx, bookingId, 'Looking forward to your event!');
          if (step === 'reject') await engine.reject(asVendor, ctx, bookingId, 'NOT_AVAILABLE', 'Sorry, we have a private function that day.');
          if (step === 'cancel') await engine.cancelByCustomer(asCustomer, bookingId, 'Plans changed');
          if (step === 'pay') await capture(prisma, payments, bookingId);
        }
        const final = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { code: true, status: true } });
        console.log(`${label}: ${final.code} → ${final.status}`);
        ok++;
      } catch (e) {
        console.warn(`${label}: skipped — ${(e as Error).message}`);
      }
    }
    console.log(`Done: ${ok}/${PLANS.length} demo bookings.`);
  } finally {
    await app.close();
  }
}

/**
 * Local stand-in for a Razorpay payment: creates the payment row exactly as createOrder does, then runs the
 * capture path the webhook uses (ledger, fee invoice, booking confirmation). Gateway ids are `demo_…`.
 */
async function capture(prisma: PrismaService, payments: PaymentsService, bookingId: string) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { status: true, currency: true, priceSnapshot: true, totalMinor: true, paidMinor: true, refundedMinor: true } });
  if (b.status !== 'AWAITING_PAYMENT') throw new Error(`cannot pay a ${b.status} booking`);
  const schedule = ((b.priceSnapshot as { breakdown?: { schedule?: Array<{ kind: string; amount_minor: number }> } }).breakdown?.schedule ?? []);
  const advance = schedule.find((s) => s.kind === 'ADVANCE');
  const kind = advance ? 'ADVANCE' : 'FULL';
  const amount = advance ? BigInt(advance.amount_minor) : b.totalMinor - (b.paidMinor - b.refundedMinor);
  const tag = randomUUID().replace(/-/g, '').slice(0, 14);
  const p = await prisma.payment.create({
    data: { bookingId, kind, methodType: 'ONLINE', amountMinor: amount, currency: b.currency, status: 'CREATED', gateway: 'RAZORPAY', gatewayOrderId: `demo_order_${tag}` },
  });
  await payments.markCaptured(p.id, { id: `demo_pay_${tag}`, amount: Number(amount), method: 'upi' });
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
