import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { OtpPurpose } from '../../generated/prisma/enums.js';
import { SmsProvider } from './sms/sms.provider.js';

/** Limits from docs/12 §17.1. DB-backed so they hold across instances without Redis. */
export const OTP_LIMITS = {
  perPhone10Min: 3,
  perPhoneDay: 10,
  perIpHour: 20,
  maxAttempts: 3,
} as const;

const MIN = 60_000;

@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsProvider,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async send(phone: string, purpose: OtpPurpose, ip?: string): Promise<{ expires_in: number; resend_after: number }> {
    const now = Date.now();
    const [last10, lastDay, ipHour] = await Promise.all([
      this.prisma.otpRequest.count({ where: { phone, createdAt: { gte: new Date(now - 10 * MIN) } } }),
      this.prisma.otpRequest.count({ where: { phone, createdAt: { gte: new Date(now - 24 * 60 * MIN) } } }),
      ip ? this.prisma.otpRequest.count({ where: { ip, createdAt: { gte: new Date(now - 60 * MIN) } } }) : 0,
    ]);
    if (last10 >= OTP_LIMITS.perPhone10Min || lastDay >= OTP_LIMITS.perPhoneDay || ipHour >= OTP_LIMITS.perIpHour) {
      throw AppError.tooMany('Too many OTP requests. Please try again later.');
    }

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.prisma.otpRequest.create({
      data: {
        phone,
        purpose,
        ip,
        codeHash: this.hash(phone, code),
        expiresAt: new Date(now + this.env.OTP_TTL_SEC * 1000),
      },
    });
    await this.sms.sendOtp(phone, code);
    return { expires_in: this.env.OTP_TTL_SEC, resend_after: 30 };
  }

  /** Consumes the latest OTP for phone+purpose or throws OTP_INVALID / OTP_EXPIRED / RATE_LIMITED. */
  async verify(phone: string, purpose: OtpPurpose, code: string): Promise<void> {
    const otp = await this.prisma.otpRequest.findFirst({
      where: { phone, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp) throw new AppError('OTP_INVALID', 'Request a new code', HttpStatus.BAD_REQUEST);
    if (otp.expiresAt.getTime() < Date.now()) throw new AppError('OTP_EXPIRED', 'Code expired', HttpStatus.GONE);
    if (otp.attempts >= OTP_LIMITS.maxAttempts) throw AppError.tooMany('Too many wrong attempts. Request a new code.');

    if (!safeEqual(otp.codeHash, this.hash(phone, code))) {
      await this.prisma.otpRequest.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
      const left = OTP_LIMITS.maxAttempts - otp.attempts - 1;
      throw new AppError('OTP_INVALID', 'Incorrect code', HttpStatus.BAD_REQUEST, [
        { field: 'code', issue: `attempts_left:${left}` },
      ]);
    }

    // Conditional update makes the code single-use even under concurrent verifies.
    const { count } = await this.prisma.otpRequest.updateMany({
      where: { id: otp.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (count !== 1) throw new AppError('OTP_INVALID', 'Code already used', HttpStatus.BAD_REQUEST);
  }

  hash(phone: string, code: string): string {
    return createHmac('sha256', this.env.OTP_PEPPER).update(`${phone}:${code}`).digest('hex');
  }
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
