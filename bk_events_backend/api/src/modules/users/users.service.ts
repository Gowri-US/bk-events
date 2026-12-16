import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../common/errors/prisma-errors.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { AppKind, BookingStatus } from '../../generated/prisma/enums.js';
import { OtpService } from '../auth/otp.service.js';
import type { AuthUser } from '../auth/auth.types.js';

/** Bookings in these states block account deletion (docs/03 A1). */
export const ACTIVE_BOOKING_STATUSES: BookingStatus[] = [
  'PENDING_VENDOR_APPROVAL',
  'AWAITING_PAYMENT',
  'CONFIRMED',
  'IN_PROGRESS',
  'DISPUTED',
];

export interface ProfilePatch {
  full_name?: string;
  avatar_url?: string | null;
  locale?: string;
  default_city_id?: string | null;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
  ) {}

  async getProfile(userId: string) {
    const u = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: { roles: { include: { role: true } }, ownedVendors: { where: { deletedAt: null }, select: { id: true, status: true } } },
    });
    if (!u) throw AppError.notFound('User');
    return {
      id: u.id,
      full_name: u.fullName,
      phone: u.phone,
      email: u.email,
      phone_verified: !!u.phoneVerifiedAt,
      email_verified: !!u.emailVerifiedAt,
      avatar_url: u.avatarUrl,
      locale: u.locale,
      default_city_id: u.defaultCityId,
      roles: u.roles.map((r) => r.role.key),
      vendors: u.ownedVendors.map((v) => ({ id: v.id, status: v.status })),
      created_at: u.createdAt,
    };
  }

  async updateProfile(userId: string, patch: ProfilePatch) {
    try {
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          fullName: patch.full_name?.trim(),
          avatarUrl: patch.avatar_url,
          locale: patch.locale,
          defaultCityId: patch.default_city_id,
        },
      });
    } catch (e) {
      if (isForeignKeyViolation(e)) throw AppError.rule('Unknown city', [{ field: 'default_city_id', issue: 'not_found' }]);
      throw e;
    }
    return this.getProfile(userId);
  }

  /** Step 1 of phone change / account deletion: OTP to the new phone, or to the current phone for deletion. */
  async requestOtp(user: AuthUser, purpose: 'CHANGE_PHONE' | 'DELETE_ACCOUNT', phone: string | undefined, ip?: string) {
    if (purpose === 'CHANGE_PHONE') {
      if (!phone) throw AppError.rule('phone is required', [{ field: 'phone', issue: 'required' }]);
      await this.assertPhoneFree(phone, user.userId);
      return this.otp.send(phone, 'CHANGE_PHONE', ip);
    }
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.userId }, select: { phone: true } });
    if (!me.phone) throw AppError.rule('No phone on this account; confirm deletion with confirm="DELETE"');
    return this.otp.send(me.phone, 'DELETE_ACCOUNT', ip);
  }

  async changePhone(userId: string, phone: string, code: string) {
    await this.assertPhoneFree(phone, userId);
    await this.otp.verify(phone, 'CHANGE_PHONE', code);
    try {
      await this.prisma.$transaction([
        this.prisma.user.update({ where: { id: userId }, data: { phone, phoneVerifiedAt: new Date() } }),
        this.prisma.userIdentity.deleteMany({ where: { userId, provider: 'PHONE' } }),
        this.prisma.userIdentity.create({ data: { userId, provider: 'PHONE', providerUid: phone } }),
      ]);
    } catch (e) {
      if (isUniqueViolation(e)) throw AppError.conflict('PHONE_TAKEN', 'This number is linked to another account');
      throw e;
    }
    return this.getProfile(userId);
  }

  /**
   * Soft-deletes the account (docs/02 FR-AUTH-06): blocks on active bookings, revokes sessions, drops
   * identities and device tokens so the phone/email/Google can sign up again. PII anonymization of the
   * row runs later (30 days) in a worker job; financial records are retained.
   */
  async deleteAccount(user: AuthUser, opts: { code?: string; confirm?: string; reason?: string }) {
    const me = await this.prisma.user.findFirst({ where: { id: user.userId, deletedAt: null }, select: { phone: true } });
    if (!me) throw AppError.notFound('User');

    if (me.phone) {
      if (!opts.code) throw AppError.rule('OTP code is required', [{ field: 'code', issue: 'required' }]);
      await this.otp.verify(me.phone, 'DELETE_ACCOUNT', opts.code);
    } else if (opts.confirm !== 'DELETE') {
      throw AppError.rule('Type DELETE to confirm', [{ field: 'confirm', issue: 'must_equal_DELETE' }]);
    }

    const [asCustomer, asVendor] = await Promise.all([
      this.prisma.booking.count({ where: { customerId: user.userId, status: { in: ACTIVE_BOOKING_STATUSES } } }),
      this.prisma.booking.count({
        where: { vendor: { ownerUserId: user.userId }, status: { in: ACTIVE_BOOKING_STATUSES } },
      }),
    ]);
    if (asCustomer + asVendor > 0) {
      throw AppError.conflict('HAS_ACTIVE_BOOKINGS', 'Complete or cancel your active bookings before deleting your account');
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.userId }, data: { status: 'DELETED', deletedAt: now } }),
      this.prisma.userIdentity.deleteMany({ where: { userId: user.userId } }),
      this.prisma.deviceToken.deleteMany({ where: { userId: user.userId } }),
      this.prisma.authSession.updateMany({ where: { userId: user.userId, revokedAt: null }, data: { revokedAt: now } }),
      this.prisma.auditLog.create({
        data: { actorId: user.userId, actorType: user.app === 'VENDOR' ? 'VENDOR' : user.app === 'ADMIN' ? 'ADMIN' : 'CUSTOMER', action: 'user.delete', entity: 'user', entityId: user.userId, after: { reason: opts.reason ?? null } },
      }),
    ]);
  }

  // ── Devices (FCM) ──
  async registerDevice(user: AuthUser, fcmToken: string, platform?: string) {
    // A token belongs to one install; re-registering moves it to the current user/app.
    await this.prisma.deviceToken.upsert({
      where: { fcmToken },
      create: { userId: user.userId, app: user.app as AppKind, fcmToken, platform },
      update: { userId: user.userId, app: user.app as AppKind, platform, lastSeenAt: new Date() },
    });
  }

  async unregisterDevice(userId: string, fcmToken: string) {
    await this.prisma.deviceToken.deleteMany({ where: { userId, fcmToken } });
  }

  private async assertPhoneFree(phone: string, userId: string) {
    const other = await this.prisma.user.findFirst({ where: { phone, deletedAt: null, NOT: { id: userId } }, select: { id: true } });
    if (other) throw AppError.conflict('PHONE_TAKEN', 'This number is linked to another account');
  }
}
