import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { t, type Locale } from '../../common/i18n.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { PlatformSettingsService } from '../settings/settings.module.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { BookingStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { STATUS_GROUPS } from './booking-state.js';
import { createAccountByAdmin } from '../users/admin-accounts.js';

const CLOSED: BookingStatus[] = ['CANCELLED', 'REJECTED', 'EXPIRED', 'DRAFT'];

/** Contact details are revealed to the other party only once the booking is confirmed (docs/01 R-14). */
const CONTACT_VISIBLE: BookingStatus[] = ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'DISPUTED'];

const detailInclude = {
  service: { select: { id: true, slug: true, title: true, category: { select: { slug: true, bookingModel: true } } } },
  package: { select: { id: true, name: true } },
  vendor: { select: { id: true, businessName: true, phone: true, email: true, logoUrl: true } },
  customer: { select: { id: true, fullName: true, phone: true, email: true } },
  event: { select: { id: true, name: true } },
  items: true,
  statusHistory: { orderBy: { createdAt: 'asc' as const } },
  holds: { where: { status: 'ACTIVE' as const } },
  payments: { orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.BookingInclude;

type Detail = Prisma.BookingGetPayload<{ include: typeof detailInclude }>;

@Injectable()
export class BookingQueriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
  ) {}

  async listForCustomer(customerId: string, q: { status_group?: keyof typeof STATUS_GROUPS; event_id?: string; cursor?: string; limit: number }, locale: Locale) {
    return this.page({ customerId, ...(q.status_group && { status: { in: STATUS_GROUPS[q.status_group] } }), ...(q.event_id && { eventId: q.event_id }) }, q, locale, 'customer');
  }

  async listForVendor(vendorId: string, q: { status?: BookingStatus; from?: string; to?: string; service_id?: string; q?: string; cursor?: string; limit: number }, locale: Locale) {
    return this.page(
      {
        vendorId,
        ...(q.status && { status: q.status }),
        ...(q.service_id && { serviceId: q.service_id }),
        ...((q.from || q.to) && { startsAt: { ...(q.from && { gte: new Date(`${q.from}T00:00:00Z`) }), ...(q.to && { lt: new Date(`${q.to}T23:59:59Z`) }) } }),
        ...(q.q && { code: { contains: q.q.toUpperCase() } }),
      },
      q,
      locale,
      'vendor',
    );
  }

  async listForAdmin(q: { status?: BookingStatus; code?: string; vendor_id?: string; customer_id?: string; category_id?: string; from?: string; to?: string; page: number; page_size: number }) {
    const where: Prisma.BookingWhereInput = {
      ...(q.status && { status: q.status }),
      ...(q.code && { code: q.code.toUpperCase() }),
      ...(q.vendor_id && { vendorId: q.vendor_id }),
      ...(q.customer_id && { customerId: q.customer_id }),
      ...(q.category_id && { service: { OR: [{ categoryId: q.category_id }, { category: { parentId: q.category_id } }] } }),
      ...((q.from || q.to) && { startsAt: { ...(q.from && { gte: new Date(`${q.from}T00:00:00Z`) }), ...(q.to && { lt: new Date(`${q.to}T23:59:59Z`) }) } }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.booking.count({ where }),
      this.prisma.booking.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.page_size,
        take: q.page_size,
        include: { service: { select: { title: true } }, vendor: { select: { businessName: true } }, customer: { select: { fullName: true, phone: true } } },
      }),
    ]);
    return {
      data: rows.map((b) => ({
        id: b.id, code: b.code, status: b.status, payment_status: b.paymentStatus, starts_at: b.startsAt,
        service: t(b.service.title, 'en'), vendor: b.vendor.businessName, customer: { name: b.customer.fullName, phone: b.customer.phone },
        total: money(b.totalMinor, b.currency), paid: money(b.paidMinor - b.refundedMinor, b.currency),
        // Still owed by the customer; nothing is owed on bookings that will not happen.
        balance: money(CLOSED.includes(b.status) ? 0n : b.totalMinor - (b.paidMinor - b.refundedMinor), b.currency),
        source: b.source, created_at: b.createdAt,
      })),
      page: { page: q.page, page_size: q.page_size, total },
    };
  }

  /** Admin "create booking for a customer": the target must be an active customer account. */
  async customerForAdminBooking(customerId: string): Promise<AuthUser> {
    const u = await this.prisma.user.findFirst({
      where: { id: customerId, deletedAt: null, roles: { some: { role: { key: 'CUSTOMER' } } } },
      select: { id: true, status: true },
    });
    if (!u) throw AppError.notFound('Customer');
    if (u.status !== 'ACTIVE') throw AppError.rule('This customer account is not active');
    return { userId: u.id, app: 'CUSTOMER', roles: ['CUSTOMER'], sessionId: randomUUID() };
  }

  /**
   * Customer for a vendor's walk-in booking: the existing account with this mobile, or a new customer account
   * (phone sign-in via OTP later). Suspended/deleted accounts are refused.
   */
  async customerForVendorBooking(fullName: string, phone: string): Promise<AuthUser> {
    const existing = await this.prisma.user.findFirst({ where: { phone, deletedAt: null }, select: { id: true, status: true } });
    if (existing && existing.status !== 'ACTIVE') throw AppError.rule('This customer account is not active', [{ field: 'customer_phone', issue: 'inactive' }]);
    const id = existing?.id ?? (await this.prisma.$transaction((tx) => createAccountByAdmin(tx, { full_name: fullName, phone }))).id;
    return { userId: id, app: 'CUSTOMER', roles: ['CUSTOMER'], sessionId: randomUUID() };
  }

  async detail(id: string, scope: { customerId?: string; vendorId?: string }, viewer: 'customer' | 'vendor' | 'admin', locale: Locale) {
    const b = await this.prisma.booking.findFirst({ where: { id, ...scope }, include: detailInclude });
    if (!b) throw AppError.notFound('Booking');
    // Whether a balance can be paid in the app now; otherwise the customer pays the vendor directly.
    return { ...this.view(b, viewer, locale), online_payment: await this.settings.onlinePaymentsEnabled() };
  }

  private async page(where: Prisma.BookingWhereInput, q: { cursor?: string; limit: number }, locale: Locale, viewer: 'customer' | 'vendor') {
    const rows = await this.prisma.booking.findMany({
      where,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: q.limit + 1,
      ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
      include: {
        service: { select: { title: true, media: { where: { kind: 'IMAGE', status: 'READY' }, orderBy: { sort: 'asc' }, take: 1, select: { url: true, thumbUrl: true } } } },
        vendor: { select: { businessName: true } },
        customer: { select: { fullName: true } },
        holds: { where: { status: 'ACTIVE' }, select: { kind: true, expiresAt: true } },
      },
    });
    const more = rows.length > q.limit;
    const data = rows.slice(0, q.limit).map((b) => ({
      id: b.id,
      code: b.code,
      status: b.status,
      payment_status: b.paymentStatus,
      starts_at: b.startsAt,
      ends_at: b.endsAt,
      guests: b.guestCount,
      service: t(b.service.title, locale),
      thumb_url: b.service.media[0]?.thumbUrl ?? b.service.media[0]?.url ?? null,
      counterpart: viewer === 'customer' ? b.vendor.businessName : firstName(b.customer.fullName),
      total: money(b.totalMinor, b.currency),
      amount_due: money(b.totalMinor - (b.paidMinor - b.refundedMinor), b.currency),
      respond_by: b.vendorResponseDueAt,
      pay_by: b.holds.find((h) => h.kind === 'HARD')?.expiresAt ?? null,
    }));
    return { data, page: { next_cursor: more ? data.at(-1)!.id : null, has_more: more } };
  }

  private view(b: Detail, viewer: 'customer' | 'vendor' | 'admin', locale: Locale) {
    const contact = viewer === 'admin' || CONTACT_VISIBLE.includes(b.status);
    return {
      id: b.id,
      code: b.code,
      status: b.status,
      payment_status: b.paymentStatus,
      starts_at: b.startsAt,
      ends_at: b.endsAt,
      timezone: b.timezone,
      guests: b.guestCount,
      customer_notes: b.customerNotes,
      service_address: b.serviceAddress,
      service: { id: b.service.id, slug: b.service.slug, title: t(b.service.title, locale), category: b.service.category.slug, booking_model: b.service.category.bookingModel },
      package: b.package && { id: b.package.id, name: t(b.package.name, locale) },
      event: b.event && { id: b.event.id, name: b.event.name },
      vendor: { id: b.vendor.id, name: b.vendor.businessName, logo_url: b.vendor.logoUrl, ...(contact && { phone: b.vendor.phone, email: b.vendor.email }) },
      customer:
        viewer === 'customer'
          ? undefined
          : { id: b.customer.id, name: contact ? b.customer.fullName : firstName(b.customer.fullName), ...(contact && { phone: b.customer.phone, email: b.customer.email }) },
      lines: b.items.map((i) => ({ type: i.itemType, name: i.name, qty: Number(i.qty), unit_price: money(i.unitPriceMinor), amount: money(i.amountMinor), tax_rate_bps: i.taxRateBps, tax: money(i.taxMinor) })),
      totals: {
        subtotal: money(b.subtotalMinor, b.currency),
        tax: money(b.taxMinor, b.currency),
        fee: money(b.feeMinor, b.currency),
        discount: money(b.discountMinor, b.currency),
        total: money(b.totalMinor, b.currency),
        paid: money(b.paidMinor, b.currency),
        refunded: money(b.refundedMinor, b.currency),
        due: money(b.totalMinor - (b.paidMinor - b.refundedMinor), b.currency),
      },
      schedule: ((b.priceSnapshot as { breakdown?: { schedule?: unknown[] } }).breakdown?.schedule ?? []) as unknown[],
      policy: b.policySnapshot,
      hold: b.holds[0] ? { kind: b.holds[0].kind, expires_at: b.holds[0].expiresAt } : null,
      respond_by: b.vendorResponseDueAt,
      payments: b.payments.map((p) => ({ id: p.id, kind: p.kind, method: p.methodType, amount: money(p.amountMinor, p.currency), status: p.status, captured_at: p.capturedAt })),
      history: b.statusHistory.map((h) => ({ from: h.fromStatus, to: h.toStatus, event: h.event, actor: h.actorType, reason: viewer === 'admin' || h.actorType !== 'ADMIN' ? h.reason : null, at: h.createdAt })),
      created_at: b.createdAt,
    };
  }
}

function firstName(name: string | null): string | null {
  return name?.split(/\s+/)[0] ?? null;
}
