import type { AppKind } from '../../generated/prisma/enums.js';

/** Identity attached to `req.user` by JwtAuthGuard. */
export interface AuthUser {
  userId: string;
  app: AppKind;
  roles: string[];
  sessionId: string;
}

export interface DeviceInfo {
  id?: string;
  name?: string;
  platform?: string;
}

export interface ClientContext {
  ip?: string;
  userAgent?: string;
}

export interface TokenPair {
  access_token: string;
  expires_in: number;
  refresh_token: string;
}
