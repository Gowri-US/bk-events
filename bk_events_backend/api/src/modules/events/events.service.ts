import { Injectable } from '@nestjs/common';
import { money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { isForeignKeyViolation } from '../../common/errors/prisma-errors.js';
import { t, type Locale } from '../../common/i18n.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { BookingStatus } from '../../generated/prisma/enums.js';

export interface EventInput {
  name: string;
  event_type_id: string;
  starts_at: string;
  ends_at: string;
  timezone?: string;
  guest_count: number;
  city_id: string;
  address?: Record<string, unknown> | null;
  lat?: number;
  lng?: number;
  budget_minor?: number | null;
  description?: string | null;
  special_requirements?: string | null;
}

/** Booking statuses that count toward the budget (docs/03 A9). */
const COMMITTED: BookingStatus[] = ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'DISPUTED'];
const ESTIMATED: BookingStatus[] = ['PENDING_VENDOR_APPROVAL', 'AWAITING_PAYMENT'];
const ACTIVE: BookingStatus[] = [...ESTIMATED, ...COMMITTED];

/** Customer events + budget planner (docs/03 A3, A9). Every query is scoped by customer_id. */
@Injectable()
export class EventsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(customerId: string, locale: Locale) {
    const rows = await this.prisma.event.findMany({
      where: { customerId, deletedAt: null },
      orderBy: { startsAt: 'asc' },
      include: { eventType: { select: { key: true, name: true } }, bookings: { where: { status: { in: ACTIVE } }, select: { status: true, totalMinor: true } } },
    });
    return rows.map((e) => {
      const committed = e.bookings.filter((b) => COMMITTED.includes(b.status)).reduce((n, b) => n + b.totalMinor, 0n);
      return {
        id: e.id,
        name: e.name,
        event_type: { key: e.eventType.key, name: t(e.eventType.name, locale) },
        starts_at: e.startsAt,
        ends_at: e.endsAt,
        guest_count: e.guestCount,
        status: e.status,
        budget: money(e.budgetMinor, e.currency),
        committed: money(committed, e.currency),
        utilization_pct: e.budgetMinor ? Math.round((Number(committed) / Number(e.budgetMinor)) * 100) : null,
        bookings: { confirmed: e.bookings.filter((b) => COMMITTED.includes(b.status)).length, pending: e.bookings.filter((b) => ESTIMATED.includes(b.status)).length },
      };
    });
  }

  async get(customerId: string, id: string) {
    const e = await this.owned(customerId, id);
    const [loc] = await this.prisma.$queryRaw<Array<{ lat: number | null; lng: number | null }>>`
      SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng FROM events WHERE id = ${id}::uuid`;
    return {
      id: e.id,
      name: e.name,
      event_type_id: e.eventTypeId,
      starts_at: e.startsAt,
      ends_at: e.endsAt,
      timezone: e.timezone,
      guest_count: e.guestCount,
      city_id: e.cityId,
      address: e.address,
      lat: loc?.lat ?? null,
      lng: loc?.lng ?? null,
      budget: money(e.budgetMinor, e.currency),
      description: e.description,
      special_requirements: e.specialRequirements,
      status: e.status,
    };
  }

  async create(customerId: string, input: EventInput) {
    const { start, end } = this.times(input.starts_at, input.ends_at);
    const id = await this.write(async (tx) => {
      const e = await tx.event.create({
        data: {
          customerId,
          name: input.name.trim(),
          eventTypeId: input.event_type_id,
          startsAt: start,
          endsAt: end,
          timezone: input.timezone,
          guestCount: input.guest_count,
          cityId: input.city_id,
          address: (input.address ?? undefined) as Prisma.InputJsonValue | undefined,
          budgetMinor: input.budget_minor == null ? null : BigInt(input.budget_minor),
          description: input.description,
          specialRequirements: input.special_requirements,
        },
      });
      await setLocation(tx, e.id, input);
      // Pre-fill budget split from the event type's template (e.g. wedding: venue 25%, catering 35%…).
      await this.seedBudget(tx, e.id, input.event_type_id, input.budget_minor);
      return e.id;
    });
    return this.get(customerId, id);
  }

  /**
   * Changing date/guests never edits bookings (each booking has its own terms); the response lists
   * affected bookings so the app can warn the user (docs/03 A3).
   */
  async update(customerId: string, id: string, input: Partial<EventInput>) {
    const before = await this.owned(customerId, id);
    const { start, end } = this.times(input.starts_at ?? before.startsAt.toISOString(), input.ends_at ?? before.endsAt.toISOString());
    await this.write(async (tx) => {
      await tx.event.update({
        where: { id },
        data: {
          name: input.name?.trim(),
          eventTypeId: input.event_type_id,
          startsAt: input.starts_at ? start : undefined,
          endsAt: input.ends_at ? end : undefined,
          timezone: input.timezone,
          guestCount: input.guest_count,
          cityId: input.city_id,
          address: input.address === null ? Prisma.DbNull : (input.address as Prisma.InputJsonValue | undefined),
          budgetMinor: input.budget_minor === undefined ? undefined : input.budget_minor === null ? null : BigInt(input.budget_minor),
          description: input.description,
          specialRequirements: input.special_requirements,
        },
      });
      await setLocation(tx, id, input);
    });
    const scheduleChanged = input.starts_at || input.ends_at || input.guest_count !== undefined;
    const affected = scheduleChanged
      ? await this.prisma.booking.findMany({ where: { eventId: id, status: { in: ACTIVE } }, select: { id: true, code: true, status: true, startsAt: true, guestCount: true } })
      : [];
    return { event: await this.get(customerId, id), affected_bookings: affected.map((b) => ({ id: b.id, code: b.code, status: b.status, starts_at: b.startsAt, guest_count: b.guestCount })) };
  }

  async remove(customerId: string, id: string) {
    await this.owned(customerId, id);
    const active = await this.prisma.booking.count({ where: { eventId: id, status: { in: ACTIVE } } });
    if (active) throw AppError.conflict('HAS_ACTIVE_BOOKINGS', 'Cancel or complete this event’s bookings first');
    await this.prisma.event.update({ where: { id }, data: { deletedAt: new Date(), status: 'CANCELLED' } });
  }

  // ── Budget (docs/03 A9) ──
  async setBudget(customerId: string, id: string, allocations: Array<{ category_id: string | null; label: string; allocated_minor: number }>, totalMinor?: number | null) {
    await this.owned(customerId, id);
    const keys = allocations.map((a) => a.category_id ?? `label:${a.label}`);
    if (new Set(keys).size !== keys.length) throw AppError.rule('One allocation per category', [{ field: 'allocations', issue: 'duplicate' }]);
    await this.write(async (tx) => {
      if (totalMinor !== undefined) await tx.event.update({ where: { id }, data: { budgetMinor: totalMinor === null ? null : BigInt(totalMinor) } });
      await tx.eventBudgetAllocation.deleteMany({ where: { eventId: id } });
      await tx.eventBudgetAllocation.createMany({
        data: allocations.map((a) => ({ eventId: id, categoryId: a.category_id, label: a.label, allocatedMinor: BigInt(a.allocated_minor) })),
      });
    });
    return this.summary(customerId, id, 'en');
  }

  async addExpense(customerId: string, id: string, input: { title: string; category_id?: string | null; amount_minor: number; paid_minor?: number; vendor_name?: string | null; due_on?: string | null }) {
    await this.owned(customerId, id);
    if ((input.paid_minor ?? 0) > input.amount_minor) throw AppError.rule('paid cannot exceed amount', [{ field: 'paid_minor', issue: 'gt_amount' }]);
    const x = await this.write((tx) =>
      tx.eventExpense.create({
        data: {
          eventId: id,
          title: input.title,
          categoryId: input.category_id ?? null,
          amountMinor: BigInt(input.amount_minor),
          paidMinor: BigInt(input.paid_minor ?? 0),
          vendorName: input.vendor_name ?? null,
          dueOn: input.due_on ? new Date(`${input.due_on}T00:00:00Z`) : null,
        },
      }),
    );
    return expenseView(x);
  }

  async updateExpense(customerId: string, id: string, expenseId: string, input: { title?: string; amount_minor?: number; paid_minor?: number; vendor_name?: string | null; due_on?: string | null }) {
    await this.owned(customerId, id);
    const before = await this.prisma.eventExpense.findFirst({ where: { id: expenseId, eventId: id } });
    if (!before) throw AppError.notFound('Expense');
    const amount = input.amount_minor === undefined ? before.amountMinor : BigInt(input.amount_minor);
    const paid = input.paid_minor === undefined ? before.paidMinor : BigInt(input.paid_minor);
    if (paid > amount) throw AppError.rule('paid cannot exceed amount', [{ field: 'paid_minor', issue: 'gt_amount' }]);
    const x = await this.prisma.eventExpense.update({
      where: { id: expenseId },
      data: { title: input.title, amountMinor: amount, paidMinor: paid, vendorName: input.vendor_name, dueOn: input.due_on === undefined ? undefined : input.due_on ? new Date(`${input.due_on}T00:00:00Z`) : null },
    });
    return expenseView(x);
  }

  async removeExpense(customerId: string, id: string, expenseId: string) {
    await this.owned(customerId, id);
    const { count } = await this.prisma.eventExpense.deleteMany({ where: { id: expenseId, eventId: id } });
    if (!count) throw AppError.notFound('Expense');
  }

  /**
   * Event dashboard: bookings grouped by category and budget figures (docs/03 A9):
   * estimated (requests/awaiting payment), committed (confirmed+), paid, remaining, utilization %.
   */
  async summary(customerId: string, id: string, locale: Locale) {
    const e = await this.owned(customerId, id);
    const [bookings, allocations, expenses] = await Promise.all([
      this.prisma.booking.findMany({
        where: { eventId: id, status: { in: ACTIVE } },
        include: { service: { select: { title: true, category: { select: { id: true, slug: true, name: true, parentId: true } } } }, vendor: { select: { businessName: true } } },
        orderBy: { startsAt: 'asc' },
      }),
      this.prisma.eventBudgetAllocation.findMany({ where: { eventId: id }, include: { category: { select: { slug: true, name: true } } } }),
      this.prisma.eventExpense.findMany({ where: { eventId: id }, orderBy: { createdAt: 'asc' } }),
    ]);

    // Budget lines are per main category; subcategory bookings roll up to their parent.
    const rollup = (c: { id: string; parentId: string | null }) => c.parentId ?? c.id;
    const lines = new Map<string, { label: string; allocated: bigint; estimated: bigint; committed: bigint; paid: bigint }>();
    const line = (key: string, label: string) => {
      if (!lines.has(key)) lines.set(key, { label, allocated: 0n, estimated: 0n, committed: 0n, paid: 0n });
      return lines.get(key)!;
    };
    for (const a of allocations) line(a.categoryId ?? `label:${a.label}`, a.category ? (t(a.category.name, locale) ?? a.label) : a.label).allocated += a.allocatedMinor;
    for (const b of bookings) {
      const l = line(rollup(b.service.category), t(b.service.category.name, locale) ?? b.service.category.slug);
      if (COMMITTED.includes(b.status)) l.committed += b.totalMinor;
      else l.estimated += b.totalMinor;
      l.paid += b.paidMinor - b.refundedMinor;
    }
    for (const x of expenses) {
      const l = line(x.categoryId ?? 'other', 'Other expenses');
      l.committed += x.amountMinor;
      l.paid += x.paidMinor;
    }

    const sum = (f: 'allocated' | 'estimated' | 'committed' | 'paid') => [...lines.values()].reduce((n, l) => n + l[f], 0n);
    const committed = sum('committed');
    const budget = e.budgetMinor;
    return {
      event_id: id,
      budget: money(budget, e.currency),
      totals: {
        estimated_total: money(committed + sum('estimated'), e.currency),
        committed: money(committed, e.currency),
        paid: money(sum('paid'), e.currency),
        pending_dues: money(committed - sum('paid'), e.currency),
        remaining: budget === null ? null : money(budget - committed, e.currency),
        utilization_pct: budget ? Math.round((Number(committed) / Number(budget)) * 1000) / 10 : null,
      },
      categories: [...lines.entries()].map(([key, l]) => ({
        key,
        label: l.label,
        allocated: money(l.allocated, e.currency),
        estimated: money(l.estimated, e.currency),
        committed: money(l.committed, e.currency),
        paid: money(l.paid, e.currency),
        remaining: money(l.allocated - l.committed, e.currency),
      })),
      bookings: bookings.map((b) => ({
        id: b.id,
        code: b.code,
        status: b.status,
        payment_status: b.paymentStatus,
        service: t(b.service.title, locale),
        vendor: b.vendor.businessName,
        category: b.service.category.slug,
        starts_at: b.startsAt,
        total: money(b.totalMinor, b.currency),
        paid: money(b.paidMinor - b.refundedMinor, b.currency),
      })),
      expenses: expenses.map(expenseView),
    };
  }

  async owned(customerId: string, id: string) {
    const e = await this.prisma.event.findFirst({ where: { id, customerId, deletedAt: null } });
    if (!e) throw AppError.notFound('Event');
    return e;
  }

  private times(startsAt: string, endsAt: string) {
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    if (!(end > start)) throw AppError.rule('ends_at must be after starts_at', [{ field: 'ends_at', issue: 'lte_start' }]);
    if (start.getTime() < Date.now() - 86_400_000) throw AppError.rule('Event date is in the past', [{ field: 'starts_at', issue: 'past' }]);
    if (start.getTime() > Date.now() + 2 * 365 * 86_400_000) throw AppError.rule('Events can be planned up to 2 years ahead', [{ field: 'starts_at', issue: 'too_far' }]);
    return { start, end };
  }

  private async seedBudget(tx: Prisma.TransactionClient, eventId: string, eventTypeId: string, budget?: number | null) {
    if (!budget) return;
    const et = await tx.eventType.findUnique({ where: { id: eventTypeId }, select: { budgetTemplate: true } });
    const template = (et?.budgetTemplate ?? null) as Record<string, number> | null;
    if (!template) return;
    const cats = await tx.category.findMany({ where: { slug: { in: Object.keys(template) }, parentId: null, deletedAt: null }, select: { id: true, slug: true } });
    await tx.eventBudgetAllocation.createMany({
      data: cats.map((c) => ({ eventId, categoryId: c.id, label: c.slug, allocatedMinor: BigInt(Math.round((budget * template[c.slug]) / 100)) })),
    });
  }

  private async write<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(fn);
    } catch (e) {
      if (isForeignKeyViolation(e)) throw AppError.rule('Unknown event type, city or category', [{ field: 'event_type_id', issue: 'not_found' }]);
      throw e;
    }
  }
}

function expenseView(x: { id: string; title: string; categoryId: string | null; amountMinor: bigint; paidMinor: bigint; vendorName: string | null; dueOn: Date | null }) {
  return { id: x.id, title: x.title, category_id: x.categoryId, amount: money(x.amountMinor), paid: money(x.paidMinor), vendor_name: x.vendorName, due_on: x.dueOn?.toISOString().slice(0, 10) ?? null };
}

async function setLocation(tx: Prisma.TransactionClient, id: string, input: { lat?: number; lng?: number }) {
  if (input.lat === undefined || input.lng === undefined) return;
  await tx.$executeRaw`UPDATE events SET location = ST_SetSRID(ST_MakePoint(${input.lng}, ${input.lat}), 4326)::geography WHERE id = ${id}::uuid`;
}
