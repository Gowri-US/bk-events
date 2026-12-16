import { Injectable } from '@nestjs/common';
import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { DocStatus, VendorStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { unapprovedRequiredDocs } from './kyc.js';
import { nextVendorStatus } from './vendor-status.js';
import { money } from '../../common/business-defaults.js';
import { t } from '../../common/i18n.js';
import { randomBytes } from 'node:crypto';
import { ACTIVE_BOOKING_STATUSES } from '../users/users.service.js';
import { createAccountByAdmin } from '../users/admin-accounts.js';
import { slugify } from './kyc.js';
import type { VendorLegalType } from '../../generated/prisma/enums.js';
import { VendorsService } from './vendors.service.js';

export type AdminVendorAction = 'START_REVIEW' | 'APPROVE' | 'REJECT' | 'SUSPEND' | 'REACTIVATE';

export interface VerificationInput {
  action: AdminVendorAction;
  note?: string;
  field_issues?: ErrorDetail[];
  document_reviews?: Array<{ document_id: string; status: Exclude<DocStatus, 'PENDING'>; note?: string }>;
  /** APPROVE: categories to approve (default: all pending). Others pending are rejected. */
  approved_category_ids?: string[];
  /**
   * APPROVE only: accept although required KYC documents / bank account are missing. Admin decision, needs a note,
   * audited. The bank account stays unverified, so the vendor cannot go ACTIVE (be bookable) or get payouts until it is.
   */
  override_kyc?: boolean;
}

export interface AdminCreateVendorInput {
  name: string;
  email: string;
  password: string;
  phone: string;
  legal_type?: VendorLegalType;
  city_id?: string;
  category_ids?: string[];
}

export interface AdminUpdateVendorInput {
  business_name?: string;
  legal_type?: VendorLegalType;
  phone?: string | null;
  email?: string | null;
  description?: string | null;
  city_id?: string | null;
  logo_media_id?: string | null;
}

export interface VendorListQuery {
  tab?: 'main' | 'accepted' | 'blocked' | 'rejected';
  status?: VendorStatus;
  city_id?: string;
  category_id?: string;
  q?: string;
  page: number;
  page_size: number;
}

const HIDDEN_FROM_ADMIN: VendorStatus[] = ['DRAFT', 'REJECTED'];

/** Admin vendor review (docs/05 C3). Every mutation and every KYC document view is audited. */
@Injectable()
export class AdminVendorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly vendors: VendorsService,
  ) {}

  async list(q: VendorListQuery) {
    const where: Prisma.VendorWhereInput = {
      deletedAt: null,
      ...(q.tab === 'accepted' && { status: { in: ['APPROVED', 'ACTIVE'] as VendorStatus[] } }),
      ...(q.tab === 'blocked' && { status: 'SUSPENDED' as const }),
      ...(q.tab === 'rejected' && { status: 'REJECTED' as const }),
      ...(q.tab === 'main' && !q.status && { status: { notIn: ['DRAFT', 'SUSPENDED', 'REJECTED', 'DEACTIVATED'] as VendorStatus[] } }),
      // Rejected and unfinished sign-ups are hidden from the admin lists (only the explicit `rejected` tab returns them).
      ...(q.status && (!q.tab || q.tab === 'main') && { status: HIDDEN_FROM_ADMIN.includes(q.status) ? { in: [] } : q.status }),
      ...(!q.tab && !q.status && { status: { notIn: HIDDEN_FROM_ADMIN } }),
      ...(q.city_id && { cityId: q.city_id }),
      ...(q.category_id && { categories: { some: { categoryId: q.category_id } } }),
      ...(q.q && {
        OR: [
          { businessName: { contains: q.q, mode: 'insensitive' } },
          { phone: { contains: q.q } },
          { email: { contains: q.q, mode: 'insensitive' } },
          { gstin: { equals: q.q.toUpperCase() } },
        ],
      }),
    };
    // Verification queue reads oldest-first; everything else newest-first.
    const queue = q.status === 'PENDING' || q.status === 'RESUBMITTED' || q.status === 'UNDER_REVIEW';
    const [total, rows] = await Promise.all([
      this.prisma.vendor.count({ where }),
      this.prisma.vendor.findMany({
        where,
        orderBy: { updatedAt: queue ? 'asc' : 'desc' },
        skip: (q.page - 1) * q.page_size,
        take: q.page_size,
        include: {
          city: { select: { slug: true } },
          categories: { select: { status: true, category: { select: { slug: true } } } },
          owner: { select: { fullName: true, phone: true } },
        },
      }),
    ]);
    return {
      data: rows.map((v) => ({
        id: v.id,
        business_name: v.businessName,
        status: v.status,
        logo_url: v.logoUrl,
        city: v.city?.slug ?? null,
        categories: v.categories.map((c) => ({ slug: c.category.slug, status: c.status })),
        owner: { name: v.owner.fullName, phone: v.owner.phone },
        rating: { avg: Number(v.ratingAvg), count: v.ratingCount },
        commission_override_bps: v.commissionOverrideBps,
        billing_mode: v.billingMode,
        waiting_since: v.updatedAt,
        created_at: v.createdAt,
      })),
      page: { page: q.page, page_size: q.page_size, total },
    };
  }

  async detail(id: string) {
    const v = await this.prisma.vendor.findFirst({
      where: { id, deletedAt: null },
      include: {
        owner: { select: { id: true, fullName: true, phone: true, email: true } },
        categories: { include: { category: { select: { id: true, slug: true, requiredDocTypes: true } } } },
        documents: { orderBy: { createdAt: 'desc' } },
        bankAccounts: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } },
        verificationLogs: { orderBy: { createdAt: 'desc' }, take: 50 },
        serviceAreas: true,
        services: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'desc' },
          take: 30,
          select: {
            id: true, title: true, status: true, priceFromMinor: true,
            category: { select: { slug: true } },
            media: { where: { kind: 'IMAGE', status: 'READY' }, orderBy: { sort: 'asc' }, take: 8, select: { id: true, url: true, thumbUrl: true } },
          },
        },
        _count: { select: { services: true, staff: true, bookings: true } },
      },
    });
    if (!v) throw AppError.notFound('Vendor');
    const snapshot = await this.vendors.kycSnapshot(id);
    return {
      id: v.id,
      business_name: v.businessName,
      legal_type: v.legalType,
      description: t(v.description, 'en') ?? null,
      logo_url: v.logoUrl,
      cover_url: v.coverUrl,
      services: v.services.map((x) => ({
        id: x.id, title: t(x.title, 'en'), status: x.status, category: x.category.slug,
        price_from: x.priceFromMinor === null ? null : money(x.priceFromMinor),
        images: x.media.map((m) => ({ id: m.id, url: m.url, thumb_url: m.thumbUrl })),
      })),
      status: v.status,
      owner: v.owner,
      phone: v.phone,
      email: v.email,
      address: v.address,
      city_id: v.cityId,
      gstin: v.gstin,
      pan_last4: v.panLast4, // full PAN never leaves the server; reviewers compare against the uploaded card
      fssai_no: v.fssaiNo,
      commission_override_bps: v.commissionOverrideBps,
      verified_at: v.verifiedAt,
      categories: v.categories.map((c) => ({ id: c.category.id, slug: c.category.slug, status: c.status, required_doc_types: c.category.requiredDocTypes })),
      documents: v.documents.map((d) => ({ id: d.id, doc_type: d.docType, mime: d.mime, status: d.status, review_note: d.reviewNote, reviewed_at: d.reviewedAt, expires_on: d.expiresOn, created_at: d.createdAt })),
      bank_accounts: v.bankAccounts.map((b) => ({ id: b.id, holder_name: b.holderName, account_last4: b.accountLast4, ifsc: b.ifsc, bank_name: b.bankName, status: b.status, is_primary: b.isPrimary, cooling_until: b.coolingUntil })),
      service_areas: v.serviceAreas.map((a) => ({ city_id: a.cityId, radius_km: a.radiusKm })),
      history: v.verificationLogs.map((l) => ({ from: l.fromStatus, to: l.toStatus, actor_id: l.actorId, note: l.note, field_issues: l.fieldIssues, at: l.createdAt })),
      unapproved_required_docs: unapprovedRequiredDocs(snapshot),
      counts: v._count,
    };
  }

  /** 5-minute signed URL; every view is audited (docs/12 §17.3). */
  async documentUrl(actor: AuthUser, vendorId: string, docId: string) {
    const d = await this.prisma.vendorDocument.findFirst({ where: { id: docId, vendorId } });
    if (!d) throw AppError.notFound('Document');
    const url = await this.storage.presignGet('PRIVATE', d.storageKey, 300, `${d.docType.toLowerCase()}-${vendorId.slice(0, 8)}`);
    await this.audit.record(actor, 'vendor_document.view', 'vendor_document', d.id, { after: { vendor_id: vendorId, doc_type: d.docType } });
    return { url, expires_in: 300 };
  }

  async verify(actor: AuthUser, vendorId: string, input: VerificationInput) {
    const vendor = await this.prisma.vendor.findFirst({ where: { id: vendorId, deletedAt: null }, select: { status: true } });
    if (!vendor) throw AppError.notFound('Vendor');
    const from = vendor.status;
    const to = nextVendorStatus(from, input.action);

    if (input.action === 'REJECT' && !input.field_issues?.length && !input.document_reviews?.some((d) => d.status === 'REJECTED')) {
      throw AppError.rule('Tell the vendor what to fix: add field_issues or reject a document');
    }
    if (input.override_kyc && (input.action !== 'APPROVE' || !input.note?.trim())) {
      throw AppError.rule('Accepting without KYC needs a note', [{ field: 'note', issue: 'required' }]);
    }
    if ((input.action === 'SUSPEND' || input.action === 'REACTIVATE') && !input.note?.trim()) {
      throw AppError.rule('A note is required', [{ field: 'note', issue: 'required' }]);
    }

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      for (const r of input.document_reviews ?? []) {
        const { count } = await tx.vendorDocument.updateMany({
          where: { id: r.document_id, vendorId },
          data: { status: r.status, reviewNote: r.note ?? null, reviewerId: actor.userId, reviewedAt: now },
        });
        if (count !== 1) throw AppError.rule('Unknown document', [{ field: 'document_reviews', issue: r.document_id }]);
      }

      if (input.action === 'APPROVE') await this.applyApproval(tx, vendorId, input.approved_category_ids, !!input.override_kyc);

      const { count } = await tx.vendor.updateMany({
        where: { id: vendorId, status: from },
        data: { status: to, ...(input.action === 'APPROVE' && { verifiedAt: now }) },
      });
      if (count !== 1) throw AppError.conflict('INVALID_STATE_TRANSITION', 'Vendor status changed meanwhile, refresh and retry');

      await tx.vendorVerificationLog.create({
        data: {
          vendorId,
          fromStatus: from,
          toStatus: to,
          actorId: actor.userId,
          note: input.note ?? null,
          fieldIssues: (input.field_issues as Prisma.InputJsonValue | undefined) ?? Prisma.DbNull,
        },
      });
      await tx.outboxEvent.create({
        data: { aggregate: 'vendor', aggregateId: vendorId, eventType: 'vendor.status_changed', payload: { from, to, action: input.action } },
      });
      await this.audit.record(actor, `vendor.${input.action.toLowerCase()}`, 'vendor', vendorId, { before: { status: from }, after: { status: to, ...input } }, tx);
    });

    if (input.action === 'REACTIVATE') await this.refreshActivation(vendorId);
    return this.detail(vendorId);
  }

  async setCommission(actor: AuthUser, vendorId: string, rateBps: number | null) {
    const before = await this.prisma.vendor.findFirst({ where: { id: vendorId, deletedAt: null }, select: { commissionOverrideBps: true } });
    if (!before) throw AppError.notFound('Vendor');
    await this.prisma.vendor.update({ where: { id: vendorId }, data: { commissionOverrideBps: rateBps } });
    await this.audit.record(actor, 'vendor.commission_override', 'vendor', vendorId, {
      before: { rate_bps: before.commissionOverrideBps },
      after: { rate_bps: rateBps },
    });
    return { commission_override_bps: rateBps };
  }

  /** Admin "Add vendor": owner account + business in one transaction. Admin creation = accepted, so it starts APPROVED. */
  async create(actor: AuthUser, input: AdminCreateVendorInput) {
    if (input.category_ids?.length) await this.vendors.assertCategories(input.category_ids);
    const id = await this.prisma.$transaction(async (tx) => {
      const owner = await createAccountByAdmin(tx, { full_name: input.name, phone: input.phone, email: input.email, password: input.password });
      const now = new Date();
      const v = await tx.vendor.create({
        data: {
          ownerUserId: owner.id,
          businessName: input.name.trim(),
          slug: `${slugify(input.name)}-${randomBytes(3).toString('hex')}`,
          legalType: input.legal_type ?? 'PROPRIETORSHIP',
          phone: input.phone,
          email: input.email.trim().toLowerCase(),
          cityId: input.city_id ?? null,
          status: 'APPROVED',
          verifiedAt: now,
          categories: { create: (input.category_ids ?? []).map((categoryId) => ({ categoryId, status: 'APPROVED' as const })) },
          ...(input.city_id && { serviceAreas: { create: { cityId: input.city_id } } }),
          staff: { create: { userId: owner.id, role: 'OWNER', status: 'ACTIVE' } },
          verificationLogs: { create: { toStatus: 'APPROVED', actorId: actor.userId, note: 'Created and approved by admin' } },
        },
      });
      await this.audit.record(actor, 'vendor.create_by_admin', 'vendor', v.id, { after: { business_name: v.businessName, owner_user_id: owner.id, phone: input.phone, email: v.email } }, tx);
      return v.id;
    });
    return this.detail(id);
  }

  async update(actor: AuthUser, vendorId: string, input: AdminUpdateVendorInput) {
    const before = await this.prisma.vendor.findFirst({
      where: { id: vendorId, deletedAt: null },
      select: { businessName: true, legalType: true, phone: true, email: true, description: true, cityId: true, logoUrl: true },
    });
    if (!before) throw AppError.notFound('Vendor');
    const data: Prisma.VendorUncheckedUpdateInput = {
      ...(input.logo_media_id !== undefined && { logoUrl: await this.vendors.logoUrlFromMedia(actor.userId, input.logo_media_id) }),
      ...(input.business_name !== undefined && { businessName: input.business_name.trim() }),
      ...(input.legal_type !== undefined && { legalType: input.legal_type }),
      ...(input.phone !== undefined && { phone: input.phone }),
      ...(input.email !== undefined && { email: input.email?.trim().toLowerCase() ?? null }),
      ...(input.description !== undefined && { description: input.description === null ? Prisma.DbNull : { en: input.description } }),
      ...(input.city_id !== undefined && { cityId: input.city_id }),
    };
    await this.prisma.vendor.update({ where: { id: vendorId }, data });
    await this.audit.record(actor, 'vendor.update_by_admin', 'vendor', vendorId, { before, after: input });
    return this.detail(vendorId);
  }

  /**
   * Soft delete: hides the vendor and its listings everywhere. Refused while the vendor has active bookings
   * (customers' money and dates must be settled first). History, invoices and the ledger are kept.
   */
  async remove(actor: AuthUser, vendorId: string, reason: string) {
    const v = await this.prisma.vendor.findFirst({ where: { id: vendorId, deletedAt: null }, select: { status: true, businessName: true } });
    if (!v) throw AppError.notFound('Vendor');
    const active = await this.prisma.booking.count({ where: { vendorId, status: { in: ACTIVE_BOOKING_STATUSES } } });
    if (active > 0) throw AppError.conflict('HAS_ACTIVE_BOOKINGS', `This vendor has ${active} active booking(s). Cancel or complete them first, or block the vendor instead.`);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.service.updateMany({ where: { vendorId, deletedAt: null }, data: { status: 'REMOVED', deletedAt: now } });
      await tx.vendorStaff.updateMany({ where: { vendorId, deletedAt: null }, data: { status: 'DISABLED', deletedAt: now } });
      await tx.vendor.update({ where: { id: vendorId }, data: { status: 'DEACTIVATED', deletedAt: now } });
      await tx.vendorVerificationLog.create({ data: { vendorId, fromStatus: v.status, toStatus: 'DEACTIVATED', actorId: actor.userId, note: `Deleted by admin: ${reason}` } });
      await this.audit.record(actor, 'vendor.delete', 'vendor', vendorId, { before: { status: v.status, business_name: v.businessName }, after: { deleted: true, reason } }, tx);
    });
    return { id: vendorId, deleted: true };
  }

  /**
   * APPROVED → ACTIVE once the vendor has a published service and a verified primary bank account.
   * Called after reactivation, and by ServicesModule when a listing is published.
   */
  async refreshActivation(vendorId: string): Promise<VendorStatus> {
    const v = await this.prisma.vendor.findUniqueOrThrow({
      where: { id: vendorId },
      select: {
        status: true,
        _count: { select: { services: { where: { status: 'PUBLISHED', deletedAt: null } }, bankAccounts: { where: { isPrimary: true, status: 'VERIFIED', deletedAt: null } } } },
      },
    });
    if (v.status !== 'APPROVED' || v._count.services === 0 || v._count.bankAccounts === 0) return v.status;
    const to = nextVendorStatus(v.status, 'ACTIVATE');
    const { count } = await this.prisma.vendor.updateMany({ where: { id: vendorId, status: 'APPROVED' }, data: { status: to } });
    if (count === 1) {
      await this.prisma.vendorVerificationLog.create({ data: { vendorId, fromStatus: 'APPROVED', toStatus: to, note: 'auto-activated' } });
      await this.audit.record(null, 'vendor.activate', 'vendor', vendorId, { after: { status: to } });
    }
    return to;
  }

  private async applyApproval(tx: Prisma.TransactionClient, vendorId: string, approvedCategoryIds?: string[], overrideKyc = false) {
    const v = await tx.vendor.findUniqueOrThrow({
      where: { id: vendorId },
      include: {
        categories: { include: { category: { select: { requiredDocTypes: true } } } },
        documents: { select: { docType: true, status: true } },
        bankAccounts: { where: { isPrimary: true, deletedAt: null } },
      },
    });
    const missing = unapprovedRequiredDocs({
      gstin: v.gstin,
      categoryRequiredDocs: [...new Set(v.categories.flatMap((c) => c.category.requiredDocTypes))],
      documents: v.documents,
    });
    if (missing.length && !overrideKyc) {
      throw AppError.rule('Approve the required documents first', missing.map((t) => ({ field: `documents.${t}`, issue: 'not_approved' })));
    }
    const bank = v.bankAccounts[0];
    if (!bank && !overrideKyc) throw AppError.rule('Vendor has no bank account', [{ field: 'bank_account', issue: 'required' }]);

    const pending = v.categories.filter((c) => c.status === 'PENDING').map((c) => c.categoryId);
    const approve = approvedCategoryIds ?? pending;
    if (approve.some((id) => !v.categories.some((c) => c.categoryId === id))) {
      throw AppError.rule('Category not requested by vendor', [{ field: 'approved_category_ids', issue: 'unknown' }]);
    }
    if (approve.length === 0 && !v.categories.some((c) => c.status === 'APPROVED')) {
      throw AppError.rule('Approve at least one category', [{ field: 'approved_category_ids', issue: 'required' }]);
    }
    await tx.vendorCategory.updateMany({ where: { vendorId, categoryId: { in: approve } }, data: { status: 'APPROVED' } });
    await tx.vendorCategory.updateMany({ where: { vendorId, status: 'PENDING', categoryId: { notIn: approve } }, data: { status: 'REJECTED' } });
    // Bank proof document was approved above; mark the primary account verified (penny-drop is P2).
    // An override never verifies bank details the admin has not checked.
    if (bank && !overrideKyc) await tx.vendorBankAccount.update({ where: { id: bank.id }, data: { status: 'VERIFIED' } });
  }
}
