import type { CookieOptions, Response } from 'express';

/** Admin web session cookies (docs/12 §17.1): httpOnly tokens + a readable CSRF token (double-submit). */
export const ADMIN_ACCESS_COOKIE = 'bk_admin_at';
export const ADMIN_REFRESH_COOKIE = 'bk_admin_rt';
export const CSRF_COOKIE = 'bk_csrf';
export const CSRF_HEADER = 'x-csrf-token';
export const ADMIN_REFRESH_PATH = '/api/v1/auth/admin';

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* ignore malformed cookie */
    }
  }
  return out;
}

export function setAdminCookies(res: Response, secure: boolean, t: { access: string; accessTtlSec: number; refresh: string; refreshTtlSec: number; csrf: string }) {
  const base: CookieOptions = { secure, sameSite: 'strict' };
  res.cookie(ADMIN_ACCESS_COOKIE, t.access, { ...base, httpOnly: true, path: '/', maxAge: t.accessTtlSec * 1000 });
  res.cookie(ADMIN_REFRESH_COOKIE, t.refresh, { ...base, httpOnly: true, path: ADMIN_REFRESH_PATH, maxAge: t.refreshTtlSec * 1000 });
  res.cookie(CSRF_COOKIE, t.csrf, { ...base, httpOnly: false, path: '/', maxAge: t.refreshTtlSec * 1000 });
}

export function clearAdminCookies(res: Response, secure: boolean) {
  const base: CookieOptions = { secure, sameSite: 'strict' };
  res.clearCookie(ADMIN_ACCESS_COOKIE, { ...base, httpOnly: true, path: '/' });
  res.clearCookie(ADMIN_REFRESH_COOKIE, { ...base, httpOnly: true, path: ADMIN_REFRESH_PATH });
  res.clearCookie(CSRF_COOKIE, { ...base, path: '/' });
}
