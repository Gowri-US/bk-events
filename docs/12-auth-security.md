# 12 – Authentication, Authorization & Security

> §19 item 17 + prompt §11.

## 17.1 Authentication
| Element | Design |
|---|---|
| Access token | JWT, ES256 (asymmetric; key id `kid` for rotation), TTL 15 min. Claims: `sub, app (CUSTOMER/VENDOR/ADMIN), roles, vid (active vendor id), perms_ver, sid (session id), iat, exp` |
| Refresh token | Opaque 256-bit random, stored as SHA-256 hash in `auth_sessions`; TTL 30 d (apps), 12 h (admin) |
| Rotation | Each refresh issues new token, marks old `replaced_by`; reuse of a replaced token ⇒ revoke whole `family_id` + alert (token theft detection) |
| Storage | Flutter: `flutter_secure_storage` (Keychain/Keystore); admin: httpOnly, Secure, SameSite=Strict cookies + double-submit CSRF token |
| OTP | 6 digits, hashed, 5 min TTL, 3 attempts; send limits 3/10 min/phone, 10/day/phone, 20/h/IP; Redis token bucket; device check (Play Integrity/App Attest P2) |
| Passwords | argon2id (m=64MB, t=3, p=1); breached-password check (k-anonymity HIBP) P2 |
| Google | Verify ID token signature, `aud` = our client ids, `email_verified` |
| Admin | Email+password; TOTP second step only when `ADMIN_MFA_REQUIRED=true` (default off — product decision 2026-11-13; recommended on for production); optional IP allowlist; idle timeout 30 min |
| Permission changes | `perms_ver` bump in Redis → guard rejects tokens with older version (forces refresh) |

```mermaid
sequenceDiagram
  App->>API: POST /auth/otp/send
  API->>SMS: OTP
  App->>API: POST /auth/otp/verify
  API-->>App: access(15m) + refresh(30d)
  App->>API: request (Bearer access)
  API-->>App: 401 TOKEN_EXPIRED
  App->>API: POST /auth/refresh (old refresh)
  API->>DB: mark old replaced, insert new (same family)
  API-->>App: new pair
```

## 17.2 Authorization
Layered guards in NestJS:
1. `JwtAuthGuard` – validates token, session not revoked (Redis denylist of `sid` for revoked sessions until exp).
2. `AppGuard` – route's app scope matches token `app` (vendor routes reject customer tokens).
3. `PermissionsGuard` – `@RequirePermissions('booking:accept')` checked against role permissions (cached map per role).
4. **Resource policy (ownership)** – in service layer via `Policy` classes, not controllers:
   - Customer: every query includes `customer_id = :sub`. Non-owned → 404.
   - Vendor isolation: every vendor query includes `vendor_id = :vid`; Prisma client extension `forVendor(vid)` auto-injects filter for vendor-scoped models; staff CREW additionally filtered by `booking_assignments`.
   - Admin: permission + optional data scope (e.g. city-scoped ops admins P3).
5. PostgreSQL Row-Level Security (defence in depth, P2): `SET LOCAL app.vendor_id` per transaction with RLS policies on vendor tables.

Contact data exposure handled by serializer groups (`@Expose({groups:['booking:confirmed']})`).

## 17.3 Security controls (prompt §11)
| Control | Implementation |
|---|---|
| Input validation | Global `ValidationPipe({whitelist, forbidNonWhitelisted, transform})`; Ajv for JSONB attributes; max body 1 MB (uploads go to S3) |
| SQL injection | Prisma parameterized; raw SQL only via `Prisma.sql` tagged templates; lint rule bans `$queryRawUnsafe` |
| XSS | API returns JSON only; user rich text stored as plain text/markdown sanitized (DOMPurify on admin render); CSP on admin (`default-src 'self'`) |
| CSRF | Admin cookies SameSite=Strict + CSRF token; mobile uses bearer (not CSRF-prone) |
| Rate limiting | Nginx `limit_req` per IP + `@nestjs/throttler` with Redis store per user/route (search 60/min, booking writes 10/min, OTP above) |
| Brute force | Exponential lockout on login (5 fails → 15 min) |
| File uploads | Pre-signed URLs with content-type & `content-length-range` conditions; allowlist (jpg, png, webp, heic, mp4, pdf); size: image 10 MB, video 100 MB, doc 10 MB; magic-byte check + ClamAV scan in worker before `READY`; images re-encoded (strips EXIF/GPS); KYC docs in **private bucket**, SSE-KMS, access only via 5-min signed URLs logged in audit |
| Webhooks | HMAC-SHA256 verify over raw body with Razorpay webhook secret (constant-time compare); dedupe by event id; IP allowlist optional |
| Idempotency | `idempotency_keys` table; lock row while processing; replay stored response |
| Secrets/PII encryption | Envelope encryption (AES-256-GCM, data key from KMS / libsodium with master key in secret manager) for PAN, bank account, TOTP secret; store last4 for display; DB at-rest encryption by provider; TLS 1.2+ everywhere |
| Chat masking | Regex detect phone/email/URLs before confirmation → masked + nudge |
| Headers | Helmet: HSTS, X-Content-Type-Options, frame-ancestors none |
| CORS | Allow admin origin only; mobile not affected |
| Audit | Interceptor logs all admin mutations, money actions, permission changes, KYC doc views; append-only table; DB role cannot UPDATE/DELETE |
| Secrets config | `.env` only in dev; staging/prod via Docker secrets / Doppler / provider secret manager; never in git (gitleaks in CI) |
| Dependencies | Dependabot/Renovate, `npm audit`, `flutter pub outdated`, Trivy image scan in CI |
| Mobile | Obfuscation (`--obfuscate --split-debug-info`), certificate pinning (P2), root/jailbreak detection warning only, no secrets in app (Razorpay key_id is public) |
| Logging hygiene | Pino redaction of `authorization, password, otp, pan, account_no, phone(mask)` |
| Privacy (DPDP) | Consent capture with version; data export/delete endpoints; breach response runbook (72 h notify) |
| Backups & DR | See 17-deployment §22.9: PITR 7 d, daily logical dumps 30 d encrypted off-site, quarterly restore drill |
| Pen test | Before launch + annually; OWASP ZAP in CI against staging |
