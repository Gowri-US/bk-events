import { z } from 'zod';

/** All runtime config, validated at boot (fail fast). Add new vars here and in .env.example. */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3001')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),

  // ── Auth (docs/12-auth-security.md) ──
  /** ES256 PEM keys; `\n` escapes allowed. Optional only outside staging/production (ephemeral dev keys). */
  JWT_PRIVATE_KEY: z.string().optional(),
  JWT_PUBLIC_KEY: z.string().optional(),
  JWT_KID: z.string().default('dev-1'),
  JWT_ISSUER: z.string().default('bk-events'),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  /** Secret mixed into OTP hashes so a DB leak doesn't reveal codes. */
  OTP_PEPPER: z.string().min(16).default('dev-only-otp-pepper-change-me'),
  OTP_TTL_SEC: z.coerce.number().int().positive().default(300),
  SMS_PROVIDER: z.enum(['console', 'msg91']).default('console'),
  GOOGLE_CLIENT_IDS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),

  // ── Storage (S3-compatible; MinIO in dev) ──
  S3_ENDPOINT: z.string().url().optional(), // omit for AWS
  /** Host put into presigned URLs when clients reach storage differently from the API (Android emulator: http://10.0.2.2:9000). */
  /** `lan` (development/test only) = this machine's current Wi-Fi IP, re-read on every upload — for testing on a real phone. */
  S3_PUBLIC_ENDPOINT: z.union([z.literal('lan'), z.string().url()]).optional(),
  S3_REGION: z.string().default('ap-south-1'),
  S3_ACCESS_KEY: z.string().default('bkminio'),
  S3_SECRET_KEY: z.string().default('bkminio123'),
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  S3_BUCKET_PUBLIC: z.string().default('bk-public'),
  S3_BUCKET_PRIVATE: z.string().default('bk-private'),
  CDN_BASE_URL: z.string().url().default('http://localhost:9000/bk-public'),

  /**
   * Admin sign-in second step (authenticator code). Off = email + password only (product decision 2026-11-13);
   * set `true` to require TOTP again — recommended for production.
   */
  ADMIN_MFA_REQUIRED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  /** Admin web cookies need Secure (HTTPS). Off only for local http development. */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v !== 'false'),

  // ── Platform as a GST supplier (convenience fee, commission invoices) ──
  PLATFORM_LEGAL_NAME: z.string().default('BK Events Private Limited'),
  PLATFORM_GSTIN: z.string().optional(),
  PLATFORM_ADDRESS: z.string().default('Thiruvananthapuram, Kerala'),
  PLATFORM_STATE_CODE: z.string().regex(/^\d{2}$/).default('32'), // Kerala

  // ── Messaging (docs/08 NotificationsModule) ──
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_OTP_TEMPLATE_ID: z.string().optional(), // DLT-approved OTP template
  EMAIL_PROVIDER: z.enum(['console', 'brevo']).default('console'),
  BREVO_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('BK Events <no-reply@bkevents.in>'),
  PUSH_PROVIDER: z.enum(['console', 'fcm']).default('console'),
  /** Firebase service-account JSON (raw or base64). */
  FCM_SERVICE_ACCOUNT: z.string().optional(),

  // ── Razorpay (docs/13). Test keys in dev/staging, live keys only in production. ──
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  RAZORPAY_API_BASE: z.string().url().default('https://api.razorpay.com/v1'),

  /** 32-byte key, base64. Encrypts PAN, bank account numbers, TOTP secrets (AES-256-GCM). */
  ENCRYPTION_KEY: z
    .string()
    .default('ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzJieXRlcyE=')
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
}).superRefine((env, ctx) => {
  if (env.NODE_ENV === 'production' || env.NODE_ENV === 'staging') {
    for (const key of ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY'] as const) {
      if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'required in staging/production' });
    }
    if (env.OTP_PEPPER.startsWith('dev-only')) {
      ctx.addIssue({ code: 'custom', path: ['OTP_PEPPER'], message: 'set a real secret' });
    }
    if (env.ENCRYPTION_KEY === 'ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzJieXRlcyE=') {
      ctx.addIssue({ code: 'custom', path: ['ENCRYPTION_KEY'], message: 'set a real key' });
    }
    for (const key of ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'] as const) {
      if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'required in staging/production' });
    }
    if (env.NODE_ENV === 'production' && env.RAZORPAY_KEY_ID?.startsWith('rzp_test_')) {
      ctx.addIssue({ code: 'custom', path: ['RAZORPAY_KEY_ID'], message: 'test key in production' });
    }
    if (!env.PLATFORM_GSTIN) ctx.addIssue({ code: 'custom', path: ['PLATFORM_GSTIN'], message: 'required on tax invoices in staging/production' });
    if (env.SMS_PROVIDER === 'msg91' && !env.MSG91_AUTH_KEY) ctx.addIssue({ code: 'custom', path: ['MSG91_AUTH_KEY'], message: 'required for msg91' });
    if (env.EMAIL_PROVIDER === 'brevo' && !env.BREVO_API_KEY) ctx.addIssue({ code: 'custom', path: ['BREVO_API_KEY'], message: 'required for brevo' });
    if (env.PUSH_PROVIDER === 'fcm' && !env.FCM_SERVICE_ACCOUNT) ctx.addIssue({ code: 'custom', path: ['FCM_SERVICE_ACCOUNT'], message: 'required for fcm' });
    if (env.SMS_PROVIDER === 'console') {
      ctx.addIssue({ code: 'custom', path: ['SMS_PROVIDER'], message: 'console provider not allowed' });
    }
  }
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (source.S3_PUBLIC_ENDPOINT === 'lan' && !['development', 'test', undefined].includes(source.NODE_ENV)) {
    throw new Error('Invalid environment configuration:\n  S3_PUBLIC_ENDPOINT: "lan" is for local development only');
  }
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  // No endpoint means real AWS. Outside staging/production that is never intended: use the local S3 from docker-compose.
  if (!env.S3_ENDPOINT && (env.NODE_ENV === 'development' || env.NODE_ENV === 'test')) env.S3_ENDPOINT = LOCAL_S3_ENDPOINT;
  return env;
}

export const LOCAL_S3_ENDPOINT = 'http://localhost:9000';

export const ENV = Symbol('ENV');
