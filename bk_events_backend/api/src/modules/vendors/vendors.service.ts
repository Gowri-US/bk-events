import { HttpStatus, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AppError } from '../../common/errors/app-error.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../common/errors/prisma-errors.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { EncryptionService } from '../../infra/crypto/encryption.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { DocType, VendorLegalType, VendorStaffRole } from '../../generated/prisma/enums.js';
import { OtpService } from '../auth/otp.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { MediaService } from '../media/media.service.js';
import type { VendorContext } from './vendor-access.js';
import { gstinMatchesPan, isValidGstin, kycMissing, slugify, type KycSnapshot } from './kyc.js';
import { KYC_EDITABLE, nextVendorStatus } from './vendor-status.js';

const MAX_OWNED_VENDORS = 5;
const BANK_COOLING_MS = 24 * 3_600_000;

export interface RegisterInput {
  business_name: string;
  legal_type: VendorLegalType;
  category_ids: string[];
  description?: Record<string, string>;
  phone?: string;
  email?: string;
}

export interface ProfileInput {
  // KYC-locked after submission
  business_name?: string;
  legal_type?: VendorLegalType;
  category_ids?: string[];
  gstin?: string | null;
  pan?: string;
  fssai_no?: string | null;
  // editable anytime
  description?: Record<string, string> | null;
  logo_url?: string | null;
  /** AVATAR media uploaded by the caller; wins over logo_url. null clears the image. */
  logo_media_id?: string | null;
  cover_url?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  address?: Record<string, unknown>;
  city_id?: string;
  lat?: number;
  lng?: number;
  service_areas?: Array<{ city_id?: string; radius_km?: number }>;
}

export interface OnboardingInput {
  business_name: string;
  legal_type: VendorLegalType;
  category_ids: string[];
  description?: Record<string, string>;
  city_id: string;
  address: { line1: string; line2?: string; postal_code: string };
  working_hours: Partial<Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', { open: string; close: string } | null>>;
  bank: BankInput & { account_no_confirm: string };
  pan: string;
  gstin?: string;
  fssai_no?: string;
  aadhaar_last4: string;
  documents: Array<{ doc_type: DocType; media_id: string }>;
}

export interface BankInput {
  holder_name: string;
  account_no: string;
  ifsc: string;
  bank_name?: string;
}

const KYC_FIELDS: Array<keyof ProfileInput> = ['business_name', 'legal_type', 'category_ids', 'gstin', 'pan', 'fssai_no'];

/** Vendor-side business, KYC and staff management (docs/04 B1, B8; docs/11 §16.9). Always scoped by ctx.vendorId. */
@Injectable()
export class VendorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: EncryptionService,
    private readonly otp: OtpService,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  // ── Registration & profile ──
  async register(user: AuthUser, input: RegisterInput) {
    const owned = await this.prisma.vendor.count({ where: { ownerUserId: user.userId, deletedAt: null } });
    if (owned >= MAX_OWNED_VENDORS) throw AppError.rule(`An account can own at most ${MAX_OWNED_VENDORS} businesses`);
    await this.assertCategories(input.category_ids);

    const vendor = await this.prisma.$transaction(async (tx) => {
      const v = await tx.vendor.create({
        data: {
          ownerUserId: user.userId,
          businessName: input.business_name.trim(),
          slug: `${slugify(input.business_name)}-${randomBytes(3).toString('hex')}`,
          legalType: input.legal_type,
          description: input.description,
          phone: input.phone,
          email: input.email,
          status: 'DRAFT',
          categories: { create: input.category_ids.map((categoryId) => ({ categoryId })) },
          staff: { create: { userId: user.userId, role: 'OWNER', status: 'ACTIVE' } },
          verificationLogs: { create: { toStatus: 'DRAFT', actorId: user.userId, note: 'registered' } },
        },
      });
      await this.audit.record(user, 'vendor.register', 'vendor', v.id, { after: { business_name: v.businessName } }, tx);
      return v;
    });
    return { id: vendor.id, status: vendor.status, slug: vendor.slug };
  }

  /**
   * Self sign-up onboarding: one form creates the business, bank account and KYC documents and submits it for
   * verification (status PENDING) atomically — no half-filled DRAFT vendors. Bank step-up OTP is skipped because
   * the phone was verified at sign-up minutes earlier; later bank changes still need it (addBankAccount).
   */
  async onboard(user: AuthUser, input: OnboardingInput) {
    if ((await this.prisma.vendor.count({ where: { ownerUserId: user.userId, deletedAt: null } })) > 0) {
      throw AppError.conflict('ALREADY_ONBOARDED', 'You already have a business. Open it from the business list.');
    }
    if (input.bank.account_no !== input.bank.account_no_confirm) {
      throw AppError.rule('Account numbers do not match', [{ field: 'bank.account_no_confirm', issue: 'mismatch' }]);
    }
    const pan = input.pan.toUpperCase();
    const gstin = input.gstin?.toUpperCase() || null;
    if (gstin && !isValidGstin(gstin)) throw AppError.rule('Invalid GSTIN', [{ field: 'gstin', issue: 'checksum' }]);
    if (gstin && !gstinMatchesPan(gstin, pan)) throw AppError.rule('GSTIN does not belong to this PAN', [{ field: 'gstin', issue: 'pan_mismatch' }]);

    const categories = await this.prisma.category.findMany({
      where: { id: { in: input.category_ids }, isActive: true, deletedAt: null },
      select: { id: true, requiredDocTypes: true },
    });
    if (categories.length !== new Set(input.category_ids).size) throw AppError.rule('Unknown category', [{ field: 'category_ids', issue: 'not_found' }]);
    const files: Prisma.VendorDocumentCreateWithoutVendorInput[] = [];
    for (const d of input.documents) {
      const m = await this.media.requireReady(d.media_id, user.userId, 'KYC_DOCUMENT');
      files.push({ docType: d.doc_type, storageKey: m.storageKey, mime: m.mime, sizeBytes: Number(m.sizeBytes), sha256: m.sha256 ?? '' });
    }

    const missing = kycMissing({
      businessName: input.business_name.trim(),
      cityId: input.city_id,
      address: input.address,
      hasLocation: false,
      gstin,
      panLast4: pan.slice(-4),
      fssaiNo: input.fssai_no ?? null,
      categoryCount: categories.length,
      categoryRequiredDocs: [...new Set(categories.flatMap((c) => c.requiredDocTypes))],
      documents: input.documents.map((d) => ({ docType: d.doc_type, status: 'PENDING' as const })),
      hasPrimaryBank: true,
    });
    if (missing.length) throw AppError.rule('Please complete all required details', missing);

    const to = nextVendorStatus('DRAFT', 'SUBMIT');
    const vendor = await this.prisma.$transaction(async (tx) => {
      const v = await tx.vendor.create({
        data: {
          ownerUserId: user.userId,
          businessName: input.business_name.trim(),
          slug: `${slugify(input.business_name)}-${randomBytes(3).toString('hex')}`,
          legalType: input.legal_type,
          description: input.description,
          address: input.address as unknown as Prisma.InputJsonValue,
          cityId: input.city_id,
          gstin,
          panEnc: this.crypto.encrypt(pan),
          panLast4: pan.slice(-4),
          fssaiNo: input.fssai_no ?? null,
          aadhaarLast4: input.aadhaar_last4,
          workingHours: input.working_hours as unknown as Prisma.InputJsonValue,
          status: to,
          categories: { create: input.category_ids.map((categoryId) => ({ categoryId })) },
          serviceAreas: { create: { cityId: input.city_id } },
          staff: { create: { userId: user.userId, role: 'OWNER', status: 'ACTIVE' } },
          bankAccounts: {
            create: {
              holderName: input.bank.holder_name.trim(),
              accountNoEnc: this.crypto.encrypt(input.bank.account_no),
              accountLast4: input.bank.account_no.slice(-4),
              ifsc: input.bank.ifsc.toUpperCase(),
              bankName: input.bank.bank_name,
              isPrimary: true,
            },
          },
          documents: { create: files },
          verificationLogs: {
            create: [
              { toStatus: 'DRAFT', actorId: user.userId, note: 'self sign-up' },
              { fromStatus: 'DRAFT', toStatus: to, actorId: user.userId, note: 'submitted' },
            ],
          },
        },
      });
      await tx.outboxEvent.create({ data: { aggregate: 'vendor', aggregateId: v.id, eventType: 'vendor.submitted', payload: { from: 'DRAFT', to } } });
      await this.audit.record(user, 'vendor.onboard', 'vendor', v.id, { after: { business_name: input.business_name, status: to, documents: input.documents.map((d) => d.doc_type) } }, tx);
      return v;
    });
    return { vendor_id: vendor.id, status: vendor.status, slug: vendor.slug };
  }

  /** Businesses this user can act for (vendor-app business switcher). */
  async myVendors(user: AuthUser) {
    const rows = await this.prisma.vendorStaff.findMany({
      where: { userId: user.userId, status: 'ACTIVE', deletedAt: null, vendor: { deletedAt: null } },
      select: { role: true, vendor: { select: { id: true, businessName: true, status: true, logoUrl: true } } },
    });
    return rows.map((r) => ({ id: r.vendor.id, business_name: r.vendor.businessName, status: r.vendor.status, logo_url: r.vendor.logoUrl, role: r.role }));
  }

  async getProfile(ctx: VendorContext) {
    const v = await this.prisma.vendor.findUniqueOrThrow({
      where: { id: ctx.vendorId },
      include: {
        categories: { include: { category: { select: { id: true, slug: true, name: true, bookingModel: true } } } },
        serviceAreas: true,
      },
    });
    const [loc] = await this.prisma.$queryRaw<Array<{ lat: number | null; lng: number | null }>>`
      SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng FROM vendors WHERE id = ${ctx.vendorId}::uuid`;
    return {
      id: v.id,
      slug: v.slug,
      status: v.status,
      role: ctx.role,
      business_name: v.businessName,
      legal_type: v.legalType,
      description: v.description,
      logo_url: v.logoUrl,
      cover_url: v.coverUrl,
      phone: v.phone,
      email: v.email,
      website: v.website,
      address: v.address,
      city_id: v.cityId,
      lat: loc?.lat ?? null,
      lng: loc?.lng ?? null,
      gstin: v.gstin,
      pan_last4: v.panLast4,
      fssai_no: v.fssaiNo,
      aadhaar_last4: v.aadhaarLast4,
      working_hours: v.workingHours,
      rating: { avg: Number(v.ratingAvg), count: v.ratingCount },
      categories: v.categories.map((c) => ({ id: c.category.id, slug: c.category.slug, name: c.category.name, booking_model: c.category.bookingModel, status: c.status })),
      service_areas: v.serviceAreas.map((a) => ({ city_id: a.cityId, radius_km: a.radiusKm })),
      kyc_editable: KYC_EDITABLE.includes(v.status),
      verified_at: v.verifiedAt,
    };
  }

  /** Public URL of a confirmed AVATAR upload owned by `userId` (vendor profile image). null → remove. */
  async logoUrlFromMedia(userId: string, mediaId: string | null): Promise<string | null> {
    if (mediaId === null) return null;
    const m = await this.media.requireReady(mediaId, userId, 'AVATAR');
    return this.media.publicUrl(m.storageKey);
  }

  async updateProfile(user: AuthUser, ctx: VendorContext, input: ProfileInput) {
    const touchesKyc = KYC_FIELDS.some((f) => input[f] !== undefined);
    if (touchesKyc && !KYC_EDITABLE.includes(ctx.status)) {
      throw new AppError('BUSINESS_RULE', 'Business identity details are locked after submission. Contact support to change them.', HttpStatus.UNPROCESSABLE_ENTITY, KYC_FIELDS.filter((f) => input[f] !== undefined).map((f) => ({ field: f, issue: 'locked' })));
    }
    const before = await this.prisma.vendor.findUniqueOrThrow({ where: { id: ctx.vendorId } });

    const pan = input.pan?.toUpperCase();
    const gstin = input.gstin === null ? null : input.gstin?.toUpperCase();
    if (gstin && !isValidGstin(gstin)) throw AppError.rule('Invalid GSTIN', [{ field: 'gstin', issue: 'checksum' }]);
    const effectiveGstin = gstin === undefined ? before.gstin : gstin;
    if (pan && effectiveGstin && !gstinMatchesPan(effectiveGstin, pan)) {
      throw AppError.rule('GSTIN does not belong to this PAN', [{ field: 'gstin', issue: 'pan_mismatch' }]);
    }
    if (input.category_ids) await this.assertCategories(input.category_ids);
    const logoUrl = input.logo_media_id !== undefined ? await this.logoUrlFromMedia(user.userId, input.logo_media_id) : input.logo_url;

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.vendor.update({
          where: { id: ctx.vendorId },
          data: {
            businessName: input.business_name?.trim(),
            legalType: input.legal_type,
            gstin,
            fssaiNo: input.fssai_no,
            ...(pan && { panEnc: this.crypto.encrypt(pan), panLast4: pan.slice(-4) }),
            description: input.description === null ? Prisma.DbNull : input.description,
            logoUrl,
            coverUrl: input.cover_url,
            phone: input.phone,
            email: input.email,
            website: input.website,
            address: input.address as Prisma.InputJsonValue | undefined,
            cityId: input.city_id,
          },
        });
        if (input.category_ids) {
          await tx.vendorCategory.deleteMany({ where: { vendorId: ctx.vendorId, categoryId: { notIn: input.category_ids } } });
          await tx.vendorCategory.createMany({ data: input.category_ids.map((categoryId) => ({ vendorId: ctx.vendorId, categoryId })), skipDuplicates: true });
        }
        if (input.service_areas) {
          await tx.vendorServiceArea.deleteMany({ where: { vendorId: ctx.vendorId } });
          await tx.vendorServiceArea.createMany({
            data: input.service_areas.map((a) => ({ vendorId: ctx.vendorId, cityId: a.city_id ?? null, radiusKm: a.radius_km ?? null })),
          });
        }
        if (input.lat !== undefined && input.lng !== undefined) {
          await tx.$executeRaw`UPDATE vendors SET location = ST_SetSRID(ST_MakePoint(${input.lng}, ${input.lat}), 4326)::geography WHERE id = ${ctx.vendorId}::uuid`;
        }
        const { pan: _omit, ...logged } = input;
        await this.audit.record(user, 'vendor.update', 'vendor', ctx.vendorId, { after: { ...logged, ...(pan && { pan_last4: pan.slice(-4) }) } }, tx);
      });
    } catch (e) {
      if (isForeignKeyViolation(e)) throw AppError.rule('Unknown city', [{ field: 'city_id', issue: 'not_found' }]);
      throw e;
    }
    return this.getProfile(ctx);
  }

  // ── KYC documents ──
  async listDocuments(ctx: VendorContext) {
    const docs = await this.prisma.vendorDocument.findMany({ where: { vendorId: ctx.vendorId }, orderBy: { createdAt: 'desc' } });
    return docs.map((d) => ({ id: d.id, doc_type: d.docType, mime: d.mime, size_bytes: d.sizeBytes, status: d.status, review_note: d.reviewNote, expires_on: d.expiresOn, created_at: d.createdAt }));
  }

  async addDocument(user: AuthUser, ctx: VendorContext, docType: DocType, mediaId: string, expiresOn?: string) {
    this.assertKycEditable(ctx);
    const m = await this.media.requireReady(mediaId, user.userId, 'KYC_DOCUMENT');
    try {
      const doc = await this.prisma.vendorDocument.create({
        data: {
          vendorId: ctx.vendorId,
          docType,
          storageKey: m.storageKey,
          mime: m.mime,
          sizeBytes: Number(m.sizeBytes),
          sha256: m.sha256 ?? '',
          expiresOn: expiresOn ? new Date(expiresOn) : undefined,
        },
      });
      await this.audit.record(user, 'vendor_document.add', 'vendor_document', doc.id, { after: { doc_type: docType } });
      return { id: doc.id, doc_type: doc.docType, status: doc.status };
    } catch (e) {
      if (isUniqueViolation(e)) throw AppError.rule('This file is already attached', [{ field: 'media_id', issue: 'duplicate' }]);
      throw e;
    }
  }

  async removeDocument(user: AuthUser, ctx: VendorContext, docId: string) {
    this.assertKycEditable(ctx);
    const doc = await this.prisma.vendorDocument.findFirst({ where: { id: docId, vendorId: ctx.vendorId } });
    if (!doc) throw AppError.notFound('Document');
    if (doc.status === 'APPROVED') throw AppError.rule('Approved documents cannot be removed');
    await this.prisma.vendorDocument.delete({ where: { id: docId } });
    await this.audit.record(user, 'vendor_document.remove', 'vendor_document', docId, { before: { doc_type: doc.docType } });
  }

  // ── Bank accounts ──
  async requestBankOtp(user: AuthUser) {
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.userId }, select: { phone: true } });
    if (!me.phone) throw AppError.rule('Add a phone number to your account first');
    return this.otp.send(me.phone, 'BANK_CHANGE');
  }

  async listBankAccounts(ctx: VendorContext) {
    const rows = await this.prisma.vendorBankAccount.findMany({ where: { vendorId: ctx.vendorId, deletedAt: null }, orderBy: { createdAt: 'desc' } });
    return rows.map((b) => ({
      id: b.id,
      holder_name: b.holderName,
      account_last4: b.accountLast4,
      ifsc: b.ifsc,
      bank_name: b.bankName,
      status: b.status,
      is_primary: b.isPrimary,
      cooling_until: b.coolingUntil,
    }));
  }

  /**
   * OTP-confirmed. New account becomes primary (PENDING until verified). Replacing a verified account
   * starts a 24 h cooling period during which payouts are held (docs/04 B7).
   */
  async addBankAccount(user: AuthUser, ctx: VendorContext, input: BankInput, code: string) {
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.userId }, select: { phone: true } });
    if (!me.phone) throw AppError.rule('Add a phone number to your account first');
    await this.otp.verify(me.phone, 'BANK_CHANGE', code);

    const hadVerified = (await this.prisma.vendorBankAccount.count({ where: { vendorId: ctx.vendorId, status: 'VERIFIED', deletedAt: null } })) > 0;
    const account = await this.prisma.$transaction(async (tx) => {
      await tx.vendorBankAccount.updateMany({ where: { vendorId: ctx.vendorId, isPrimary: true }, data: { isPrimary: false } });
      const b = await tx.vendorBankAccount.create({
        data: {
          vendorId: ctx.vendorId,
          holderName: input.holder_name.trim(),
          accountNoEnc: this.crypto.encrypt(input.account_no),
          accountLast4: input.account_no.slice(-4),
          ifsc: input.ifsc.toUpperCase(),
          bankName: input.bank_name,
          isPrimary: true,
          coolingUntil: hadVerified ? new Date(Date.now() + BANK_COOLING_MS) : null,
        },
      });
      await this.audit.record(user, 'vendor_bank.add', 'vendor_bank_account', b.id, { after: { account_last4: b.accountLast4, ifsc: b.ifsc } }, tx);
      return b;
    });
    // TODO(payouts): penny-drop verification via RazorpayX Fund Account Validation (P2); admin verifies manually in MVP.
    return { id: account.id, account_last4: account.accountLast4, status: account.status, cooling_until: account.coolingUntil };
  }

  // ── Verification ──
  async kycSnapshot(vendorId: string): Promise<KycSnapshot> {
    const v = await this.prisma.vendor.findUniqueOrThrow({
      where: { id: vendorId },
      include: {
        categories: { include: { category: { select: { requiredDocTypes: true } } } },
        documents: { select: { docType: true, status: true } },
        bankAccounts: { where: { isPrimary: true, deletedAt: null }, select: { id: true } },
      },
    });
    const [loc] = await this.prisma.$queryRaw<Array<{ has: boolean }>>`SELECT location IS NOT NULL AS has FROM vendors WHERE id = ${vendorId}::uuid`;
    return {
      businessName: v.businessName,
      cityId: v.cityId,
      address: v.address,
      hasLocation: !!loc?.has,
      gstin: v.gstin,
      panLast4: v.panLast4,
      fssaiNo: v.fssaiNo,
      categoryCount: v.categories.length,
      categoryRequiredDocs: [...new Set(v.categories.flatMap((c) => c.category.requiredDocTypes))],
      documents: v.documents,
      hasPrimaryBank: v.bankAccounts.length > 0,
    };
  }

  async verificationStatus(ctx: VendorContext) {
    const [snapshot, lastLog] = await Promise.all([
      this.kycSnapshot(ctx.vendorId),
      this.prisma.vendorVerificationLog.findFirst({ where: { vendorId: ctx.vendorId }, orderBy: { createdAt: 'desc' } }),
    ]);
    return {
      status: ctx.status,
      missing: KYC_EDITABLE.includes(ctx.status) ? kycMissing(snapshot) : [],
      last_note: lastLog?.note ?? null,
      field_issues: ctx.status === 'REJECTED' ? (lastLog?.fieldIssues ?? []) : [],
    };
  }

  async submit(user: AuthUser, ctx: VendorContext) {
    const to = nextVendorStatus(ctx.status, 'SUBMIT');
    const missing = kycMissing(await this.kycSnapshot(ctx.vendorId));
    if (missing.length) throw AppError.rule('Complete your profile before submitting', missing);

    await this.prisma.$transaction(async (tx) => {
      // Conditional update: a concurrent submit/admin action can't double-transition.
      const { count } = await tx.vendor.updateMany({ where: { id: ctx.vendorId, status: ctx.status }, data: { status: to } });
      if (count !== 1) throw AppError.conflict('INVALID_STATE_TRANSITION', 'Status changed, please refresh');
      // Rejected documents are superseded by new uploads; reset category approvals for re-review.
      await tx.vendorCategory.updateMany({ where: { vendorId: ctx.vendorId, status: 'REJECTED' }, data: { status: 'PENDING' } });
      await tx.vendorVerificationLog.create({ data: { vendorId: ctx.vendorId, fromStatus: ctx.status, toStatus: to, actorId: user.userId, note: 'submitted' } });
      await tx.outboxEvent.create({ data: { aggregate: 'vendor', aggregateId: ctx.vendorId, eventType: 'vendor.submitted', payload: { from: ctx.status, to } } });
      await this.audit.record(user, 'vendor.submit', 'vendor', ctx.vendorId, { before: { status: ctx.status }, after: { status: to } }, tx);
    });
    return { status: to };
  }

  // ── Staff (docs/04 B8) ──
  async listStaff(ctx: VendorContext) {
    const rows = await this.prisma.vendorStaff.findMany({
      where: { vendorId: ctx.vendorId, deletedAt: null },
      include: { user: { select: { fullName: true, phone: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((s) => ({ id: s.id, user_id: s.userId, name: s.user.fullName, phone: s.user.phone, role: s.role, status: s.status }));
  }

  async inviteStaff(user: AuthUser, ctx: VendorContext, phone: string, role: VendorStaffRole) {
    this.assertCanAssign(ctx, role);
    const staffUser = await this.findOrCreateUserByPhone(phone);
    if (staffUser.id === user.userId) throw AppError.rule('You are already a member');
    try {
      const s = await this.prisma.vendorStaff.create({
        data: { vendorId: ctx.vendorId, userId: staffUser.id, role, status: 'ACTIVE', invitedBy: user.userId },
      });
      await this.audit.record(user, 'vendor_staff.invite', 'vendor_staff', s.id, { after: { role, phone } });
      // TODO(notifications): SMS invite "You've been added to {business} on BK Events".
      return { id: s.id, user_id: staffUser.id, role: s.role, status: s.status };
    } catch (e) {
      if (isUniqueViolation(e)) throw AppError.conflict('IN_USE', 'This person is already on your team');
      throw e;
    }
  }

  async updateStaff(user: AuthUser, ctx: VendorContext, staffId: string, patch: { role?: VendorStaffRole; status?: 'ACTIVE' | 'DISABLED' }) {
    const s = await this.prisma.vendorStaff.findFirst({ where: { id: staffId, vendorId: ctx.vendorId, deletedAt: null } });
    if (!s) throw AppError.notFound('Staff member');
    if (s.role === 'OWNER') throw AppError.rule('The owner cannot be changed');
    this.assertCanAssign(ctx, s.role);
    if (patch.role) this.assertCanAssign(ctx, patch.role);
    const after = await this.prisma.vendorStaff.update({ where: { id: staffId }, data: { role: patch.role, status: patch.status } });
    await this.audit.record(user, 'vendor_staff.update', 'vendor_staff', staffId, { before: { role: s.role, status: s.status }, after: patch });
    return { id: after.id, role: after.role, status: after.status };
  }

  // ── internals ──
  private assertKycEditable(ctx: VendorContext) {
    if (!KYC_EDITABLE.includes(ctx.status)) throw AppError.rule('Documents are locked while your business is under review or approved');
  }

  /** Nobody assigns OWNER; managers can't create or modify other managers. */
  private assertCanAssign(ctx: VendorContext, role: VendorStaffRole) {
    if (role === 'OWNER') throw AppError.rule('There can only be one owner');
    if (ctx.role === 'MANAGER' && role === 'MANAGER') throw new AppError('FORBIDDEN', 'Only the owner can manage managers', HttpStatus.FORBIDDEN);
  }

  async assertCategories(ids: string[]) {
    const unique = [...new Set(ids)];
    const found = await this.prisma.category.count({ where: { id: { in: unique }, isActive: true, deletedAt: null } });
    if (found !== unique.length) throw AppError.rule('Unknown or inactive category', [{ field: 'category_ids', issue: 'not_found' }]);
  }

  /** Staff invited by phone sign in later with OTP; the account must already carry the CUSTOMER role. */
  private async findOrCreateUserByPhone(phone: string) {
    const existing = await this.prisma.user.findFirst({ where: { phone, deletedAt: null }, select: { id: true, status: true } });
    if (existing) {
      if (existing.status !== 'ACTIVE') throw AppError.rule('This account is not active');
      return existing;
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const role = await tx.role.upsert({
          where: { key: 'CUSTOMER' },
          create: { key: 'CUSTOMER', name: 'Customer', scope: 'CUSTOMER', isSystem: true },
          update: {},
        });
        return tx.user.create({
          data: { phone, identities: { create: { provider: 'PHONE', providerUid: phone } }, roles: { create: { roleId: role.id } } },
          select: { id: true, status: true },
        });
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      return this.prisma.user.findFirstOrThrow({ where: { phone, deletedAt: null }, select: { id: true, status: true } });
    }
  }
}
