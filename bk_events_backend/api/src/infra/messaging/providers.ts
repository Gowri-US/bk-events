import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { GoogleAuth } from 'google-auth-library';
import { ENV, type Env } from '../../config/env.js';

/**
 * Delivery ports (docs/08: notifications go through adapters so providers can be swapped).
 * Console implementations print to the log in development; env.ts blocks them in staging/production for SMS.
 */

// ── SMS ──
export abstract class SmsProvider {
  abstract sendOtp(phone: string, code: string): Promise<void>;
  /** India requires DLT-registered templates; `templateId` is the provider's approved template. */
  abstract sendText(phone: string, text: string, templateId?: string | null, vars?: Record<string, string>): Promise<void>;
}

@Injectable()
export class ConsoleSmsProvider extends SmsProvider {
  private readonly logger = new Logger('SMS');
  async sendOtp(phone: string, code: string) {
    this.logger.log(`OTP for ${phone}: ${code}`);
  }
  async sendText(phone: string, text: string) {
    this.logger.log(`to ${phone}: ${text}`);
  }
}

/** MSG91 Flow API (DLT templates). */
@Injectable()
export class Msg91SmsProvider extends SmsProvider {
  constructor(@Inject(ENV) private readonly env: Env) {
    super();
  }
  async sendOtp(phone: string, code: string) {
    await this.flow(this.env.MSG91_OTP_TEMPLATE_ID ?? '', phone, { otp: code });
  }
  async sendText(phone: string, _text: string, templateId?: string | null, vars: Record<string, string> = {}) {
    if (!templateId) throw new Error('SMS template has no DLT provider_template_id');
    await this.flow(templateId, phone, vars);
  }
  private async flow(templateId: string, phone: string, vars: Record<string, string>) {
    const res = await fetch('https://control.msg91.com/api/v5/flow/', {
      method: 'POST',
      headers: { authkey: this.env.MSG91_AUTH_KEY ?? '', 'Content-Type': 'application/json' },
      body: JSON.stringify({ template_id: templateId, recipients: [{ mobiles: phone.replace(/^\+/, ''), ...vars }] }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`MSG91 ${res.status}: ${await res.text().catch(() => '')}`);
  }
}

// ── Email ──
export abstract class EmailProvider {
  abstract send(to: string, subject: string, text: string, html?: string): Promise<void>;
}

@Injectable()
export class ConsoleEmailProvider extends EmailProvider {
  private readonly logger = new Logger('Email');
  async send(to: string, subject: string, text: string) {
    this.logger.log(`to ${to}: ${subject} — ${text.slice(0, 200)}`);
  }
}

/** Brevo transactional email API. */
@Injectable()
export class BrevoEmailProvider extends EmailProvider {
  constructor(@Inject(ENV) private readonly env: Env) {
    super();
  }
  async send(to: string, subject: string, text: string, html?: string) {
    const m = /^(.*)<(.+)>$/.exec(this.env.EMAIL_FROM);
    const sender = m ? { name: m[1].trim(), email: m[2].trim() } : { email: this.env.EMAIL_FROM };
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': this.env.BREVO_API_KEY ?? '', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender, to: [{ email: to }], subject, textContent: text, ...(html && { htmlContent: html }) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text().catch(() => '')}`);
  }
}

// ── Push ──
export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, string>;
  /** Big picture. FCM only loads https images, so others are left out of the push. */
  imageUrl?: string;
}

/** `invalidTokens` lets the caller delete uninstalled devices. */
export abstract class PushProvider {
  abstract send(tokens: string[], msg: PushMessage): Promise<{ sent: number; invalidTokens: string[] }>;
}

@Injectable()
export class ConsolePushProvider extends PushProvider {
  private readonly logger = new Logger('Push');
  async send(tokens: string[], msg: PushMessage) {
    this.logger.log(`${tokens.length} device(s): ${msg.title} — ${msg.body}`);
    return { sent: tokens.length, invalidTokens: [] };
  }
}

/** FCM HTTP v1 with a service-account OAuth token. */
@Injectable()
export class FcmPushProvider extends PushProvider {
  private readonly auth: GoogleAuth;
  private readonly projectId: string;

  constructor(@Inject(ENV) env: Env) {
    super();
    const raw = env.FCM_SERVICE_ACCOUNT ?? '{}';
    const credentials = JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')) as { project_id?: string };
    this.projectId = credentials.project_id ?? '';
    this.auth = new GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/firebase.messaging'] });
  }

  async send(tokens: string[], msg: PushMessage) {
    const token = await this.auth.getAccessToken();
    const invalidTokens: string[] = [];
    let sent = 0;
    await Promise.all(
      tokens.map(async (t) => {
        const res = await fetch(`https://fcm.googleapis.com/v1/projects/${this.projectId}/messages:send`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: { token: t, notification: { title: msg.title, body: msg.body, ...(msg.imageUrl?.startsWith('https://') && { image: msg.imageUrl }) }, data: msg.data ?? {}, android: { priority: 'high' } } }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) sent++;
        else if (res.status === 404 || res.status === 400) {
          const err = (await res.json().catch(() => ({}))) as { error?: { details?: Array<{ errorCode?: string }> } };
          if (err.error?.details?.some((d) => d.errorCode === 'UNREGISTERED' || d.errorCode === 'INVALID_ARGUMENT')) invalidTokens.push(t);
        }
      }),
    );
    return { sent, invalidTokens };
  }
}

@Global()
@Module({
  providers: [
    { provide: SmsProvider, inject: [ENV], useFactory: (env: Env) => (env.SMS_PROVIDER === 'msg91' ? new Msg91SmsProvider(env) : new ConsoleSmsProvider()) },
    { provide: EmailProvider, inject: [ENV], useFactory: (env: Env) => (env.EMAIL_PROVIDER === 'brevo' ? new BrevoEmailProvider(env) : new ConsoleEmailProvider()) },
    { provide: PushProvider, inject: [ENV], useFactory: (env: Env) => (env.PUSH_PROVIDER === 'fcm' ? new FcmPushProvider(env) : new ConsolePushProvider()) },
  ],
  exports: [SmsProvider, EmailProvider, PushProvider],
})
export class MessagingModule {}
