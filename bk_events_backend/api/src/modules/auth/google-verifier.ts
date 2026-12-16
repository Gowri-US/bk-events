import { Inject, Injectable } from '@nestjs/common';
import { OAuth2Client } from 'google-auth-library';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';

export interface GoogleProfile {
  sub: string;
  email: string;
  name?: string;
  picture?: string;
}

/** Verifies Google ID tokens server-side (signature, audience, email_verified). */
@Injectable()
export class GoogleVerifier {
  private readonly client = new OAuth2Client();

  constructor(@Inject(ENV) private readonly env: Env) {}

  async verify(idToken: string): Promise<GoogleProfile> {
    if (this.env.GOOGLE_CLIENT_IDS.length === 0) {
      throw AppError.unauthorized('UNAUTHENTICATED', 'Google sign-in is not configured');
    }
    try {
      const ticket = await this.client.verifyIdToken({ idToken, audience: this.env.GOOGLE_CLIENT_IDS });
      const p = ticket.getPayload();
      if (!p?.sub || !p.email || !p.email_verified) throw new Error('unverified');
      return { sub: p.sub, email: p.email.toLowerCase(), name: p.name, picture: p.picture };
    } catch {
      throw AppError.unauthorized('UNAUTHENTICATED', 'Invalid Google token');
    }
  }
}
