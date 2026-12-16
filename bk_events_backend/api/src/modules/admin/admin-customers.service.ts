import { Injectable } from '@nestjs/common';
import { money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { t } from '../../common/i18n.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { UserStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ACTIVE_BOOKING_STATUSES } from '../users/users.service.js';
import { createAccountByAdmin } from '../users/admin-accounts.js';

export interface CustomerQuery {
  q?: string;
  status?: UserStatus;
  city_id?: string;
  has_bookings?: boolean;
  joined_from?: string;
  joined_to?: string;
  page: number;
  page_size: number;
}

/** Customer management (docs/05 C2). Mutations are audited; anonymisation implements DPDP erasure requests. */
@Injectable()
export class AdminCustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(q: CustomerQuery) {
    const where: Prisma.UserWhereInput = {
      roles: { some: { role: { key: 'CUSTOMER' } } },
      deletedAt: q.status === 'DELETED' ? { not: null } : null,
      ...(q.status && q.status !== 'DELETED' && { status: q.status }),
      ...(q.city_id && { defaultCityId: q.city_id }),
      ...(q.has_bookings !== undefined && { bookings: q.has_bookings ? { some: {} } : { none: {} } }),
      ...((q.joined_from || q.joined_to) && {
        createdAt: { ...(q.joined_from && { gte: new Date(`${q.joined_from}T00:00:00+05:30`) }), ...(q.joined_to && { lt: new Date(`${q.joined_to}T23:59:59+05:30`) }) },
      }),
      ...(q.q && {
        OR: [
          { fullName: { contains: q.q, mode: 'insensitive' } },
          { email: { contains: q.q, mode: 'insensitive' } },
          { phone: { contains: q.q.replace(/\s/g, '') } },
        ],
      }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.page_size,
        take: q.page_size,
        select: { id: true, fullName: true, phone: true, email: true, status: true, createdAt: true, lastLoginAt: true, defaultCity: { select: { name: true } }, _count: { select: { bookings: true } } },
      }),
    ]);
    const ids = rows.map((r) => r.id);
    const sessions = ids.length
      ? await this.prisma.authSession.findMany({ where: { userId: { in: ids } }, select: { userId: true, app: true, platform: true, userAgent: true }, distinct: ['userId', 'app', 'platform'] })
      : [];
    const gbv = ids.length
      ? await this.prisma.booking.groupBy({ by: ['customerId'], where: { customerId: { in: ids }, status: { in: ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'] } }, _sum: { totalMinor: true } })
      : [];
    return {
      data: rows.map((u) => ({
        id: u.id,
        name: u.fullName,
        phone: u.phone,
        email: u.email,
        status: u.status,
        city: t(u.defaultCity?.name, 'en'),
        bookings: u._count.bookings,
        gbv: money(gbv.find((g) => g.customerId === u.id)?._sum.totalMinor ?? 0n),
        joined_at: u.createdAt,
        last_login_at: u.lastLoginAt,
        platforms: platformsOf(sessions.filter((x) => x.userId === u.id)),
      })),
      page: { page: q.page, page_size: q.page_size, total },
    };
  }

  /** Admin "Add customer" — phone-OTP account (plus email sign-in when email + password are given). */
  async create(actor: AuthUser, input: { full_name: string; phone: string; email?: string; password?: string; city_id?: string }) {
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await createAccountByAdmin(tx, input);
      if (input.city_id) await tx.user.update({ where: { id: u.id }, data: { defaultCityId: input.city_id } });
      await this.audit.record(actor, 'customer.create_by_admin', 'user', u.id, { after: { full_name: u.fullName, phone: u.phone, email: u.email } }, tx);
      return u;
    });
    return { id: user.id, name: user.fullName, phone: user.phone, email: user.email };
  }

  async detail(id: string) {
    const u = await this.prisma.user.findFirst({
      where: { id, roles: { some: { role: { key: 'CUSTOMER' } } } },
      include: {
        defaultCity: { select: { name: true } },
        identities: { select: { provider: true } },
        _count: { select: { events: true, reviews: true, tickets: true } },
      },
    });
    if (!u) throw AppError.notFound('Customer');
    const [byStatus, money_, recent, tickets, refunds] = await Promise.all([
      this.prisma.booking.groupBy({ by: ['status'], where: { customerId: id }, _count: { _all: true } }),
      this.prisma.booking.aggregate({ where: { customerId: id }, _sum: { paidMinor: true, refundedMinor: true } }),
      this.prisma.booking.findMany({ where: { customerId: id }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, code: true, status: true, paymentStatus: true, startsAt: true, totalMinor: true, vendor: { select: { businessName: true } } } }),
      this.prisma.ticket.findMany({ where: { openedBy: id }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, code: true, subject: true, status: true, createdAt: true } }),
      this.prisma.refund.count({ where: { booking: { customerId: id }, status: { in: ['PENDING', 'PROCESSING', 'FAILED'] } } }),
    ]);
    return {
      id: u.id,
      name: u.fullName,
      phone: u.phone,
      email: u.email,
      status: u.status,
      deleted_at: u.deletedAt,
      locale: u.locale,
      city: t(u.defaultCity?.name, 'en'),
      sign_in_methods: u.identities.map((i) => i.provider),
      phone_verified: !!u.phoneVerifiedAt,
      email_verified: !!u.emailVerifiedAt,
      joined_at: u.createdAt,
      last_login_at: u.lastLoginAt,
      counts: { events: u._count.events, reviews: u._count.reviews, tickets: u._count.tickets, open_refunds: refunds },
      bookings_by_status: Object.fromEntries(byStatus.map((b) => [b.status, b._count._all])),
      money: { paid: money(money_._sum.paidMinor ?? 0n), refunded: money(money_._sum.refundedMinor ?? 0n) },
      recent_bookings: recent.map((b) => ({ id: b.id, code: b.code, status: b.status, payment_status: b.paymentStatus, starts_at: b.startsAt, vendor: b.vendor.businessName, total: money(b.totalMinor) })),
      recent_tickets: tickets,
    };
  }

  /** Suspension blocks sign-in (status check in AuthService) and ends every session now. */
  async setStatus(actor: AuthUser, id: string, status: 'ACTIVE' | 'SUSPENDED', reason: string) {
    const u = await this.prisma.user.findFirst({ where: { id, deletedAt: null, roles: { some: { role: { key: 'CUSTOMER' } } } }, select: { status: true, roles: { select: { role: { select: { scope: true } } } } } });
    if (!u) throw AppError.notFound('Customer');
    if (u.roles.some((r) => r.role.scope === 'ADMIN')) throw AppError.rule('Manage admin accounts in Admin users');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { status } }),
      ...(status === 'SUSPENDED' ? [this.prisma.authSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } })] : []),
    ]);
    await this.audit.record(actor, `customer.${status === 'SUSPENDED' ? 'suspend' : 'reactivate'}`, 'user', id, { before: { status: u.status }, after: { status, reason } });
    return { id, status };
  }

  /**
   * DPDP erasure (docs/02 FR-AUTH-06, docs/12): removes personal data, keeps bookings and money records
   * (retained for tax law) attached to an anonymous user. Blocked while bookings are active.
   */
  async anonymize(actor: AuthUser, id: string, reason: string) {
    const u = await this.prisma.user.findFirst({ where: { id, roles: { some: { role: { key: 'CUSTOMER' } } } }, select: { id: true, roles: { select: { role: { select: { scope: true } } } } } });
    if (!u) throw AppError.notFound('Customer');
    if (u.roles.some((r) => r.role.scope === 'ADMIN')) throw AppError.rule('Admin accounts cannot be anonymised here');
    const active = await this.prisma.booking.count({ where: { customerId: id, status: { in: ACTIVE_BOOKING_STATUSES } } });
    if (active) throw AppError.conflict('HAS_ACTIVE_BOOKINGS', `${active} active booking(s) must be completed or cancelled first`);
    const owned = await this.prisma.vendor.count({ where: { ownerUserId: id, deletedAt: null } });
    if (owned) throw AppError.rule('This person owns a vendor business; deactivate it first');

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id },
        data: { fullName: 'Deleted user', phone: null, email: null, avatarUrl: null, passwordHash: null, mfaSecretEnc: null, status: 'DELETED', deletedAt: now },
      }),
      this.prisma.userIdentity.deleteMany({ where: { userId: id } }),
      this.prisma.deviceToken.deleteMany({ where: { userId: id } }),
      this.prisma.address.updateMany({ where: { userId: id }, data: { line1: '[removed]', line2: null, postalCode: null, label: null, deletedAt: now } }),
      this.prisma.$executeRaw`UPDATE addresses SET location = NULL WHERE user_id = ${id}::uuid`, // map pins are personal data too
      this.prisma.authSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } }),
      this.prisma.notificationPreference.deleteMany({ where: { userId: id } }),
      this.prisma.favourite.deleteMany({ where: { userId: id } }),
    ]);
    await this.audit.record(actor, 'customer.anonymize', 'user', id, { after: { reason } });
    return { id, status: 'DELETED' };
  }
}

/** Platforms a customer has signed in from. Sessions created before the `platform` column existed fall back to the user agent. */
export function platformsOf(rows: { app: string; platform: string | null; userAgent: string | null }[]): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    if (r.app === 'ADMIN') continue;
    const p = r.platform ?? (r.userAgent && /Mozilla\//.test(r.userAgent) ? 'web' : r.userAgent ? 'mobile' : null);
    if (p) out.add(p);
  }
  return [...out].sort();
}
