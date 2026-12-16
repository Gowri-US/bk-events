# Vendor Sign-up & Onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vendors sign up in the vendor app (name, mobile, email, address, password + OTP), fill all business/KYC details in one form, land on Home "Under verification", and appear in the admin panel with Accept/Reject (no Draft shown).

**Architecture:** Two new public auth endpoints (stateless signup: start → OTP, verify → create user + tokens) and one vendor onboarding endpoint that creates the vendor, profile, bank account, documents and submits it in one transaction by reusing `VendorsService` internals. Vendor app gets Sign-up and Complete-details screens; admin hides DRAFT.

**Tech Stack:** NestJS 12 + Prisma 7 + Vitest (API), Flutter + Riverpod + GoRouter (vendor app), Next.js (admin).

**Spec:** `docs/superpowers/specs/2026-11-25-vendor-signup-design.md`

## Global Constraints

- Phone format E.164 `+91XXXXXXXXXX`; password 10–128 chars (same as `EmailRegisterDto`).
- OTP purpose: reuse `LOGIN` (no enum change); limits from `OTP_LIMITS` in `auth/otp.service.ts` apply.
- Aadhaar: store **last 4 digits only** (`vendors.aadhaar_last4`) + card image as `ID_PROOF` document (private bucket). Never accept or store a 12-digit Aadhaar.
- Bank account added during onboarding skips the `BANK_CHANGE` OTP; `POST /vendor/bank-accounts` keeps it.
- Required documents follow existing `requiredDocTypes()` (`vendors/kyc.ts`): `ID_PROOF`, `PAN`, `BANK_PROOF`, `GST_CERT` when GSTIN given, plus category-required (e.g. `FSSAI`).
- Map pin becomes **optional** for submission (no pin UI in scope; cities have no coordinates). Spec non-goal: map pin.
- Schema change must update `docs/09-database.md` (CLAUDE.md rule). Expand-only migration.
- No git in the repo yet (G0 pending): "commit" steps are replaced by running the full suite.

## Review Focus

- Phone or email already belongs to an account → signup/start returns 409 `PHONE_TAKEN`/`EMAIL_TAKEN` before sending an OTP (test in Task 1).
- Signup/verify replayed after success (double tap) → second call fails cleanly (OTP consumed / phone taken), no duplicate user (test in Task 1).
- A signed-up user who already owns a vendor calls onboarding again → 409, no second vendor (test in Task 3).
- Account number and confirmation differ, or GSTIN doesn't match PAN → 400 with field errors, nothing created (test in Task 3).
- Onboarding transaction fails midway (e.g. media not READY) → no vendor, no bank row, no docs left behind (test in Task 3).

---

### Task 1: Vendor sign-up auth endpoints

**Files:**
- Modify: `bk_events_backend/api/src/modules/auth/dto/auth.dto.ts` (add DTOs)
- Modify: `bk_events_backend/api/src/modules/auth/auth.service.ts` (add 2 methods; reuse `createUser`, `completeLogin`, `ARGON2_OPTS`)
- Modify: `bk_events_backend/api/src/modules/auth/auth.controller.ts` (2 `@Public()` routes)
- Test: `bk_events_backend/api/src/modules/auth/vendor-signup.spec.ts` (new; mirror mocking style of existing `auth.service.spec.ts` if present, else `users.service.spec.ts`)

**Interfaces:**
- Produces:
  - `POST /api/v1/auth/vendor/signup/start` body `VendorSignupStartDto { full_name: string(2–120); phone: E164; email: email; address: string(5–300); password: string(10–128) }` → `200 { expires_in, resend_after }`
  - `POST /api/v1/auth/vendor/signup/verify` body `VendorSignupVerifyDto extends VendorSignupStartDto { code: 6 digits; device?: DeviceDto }` → `201 AuthResult` (same shape as `/auth/otp/verify`, app = `VENDOR`)
  - `AuthService.startVendorSignup(input, ip?): Promise<{expires_in; resend_after}>`
  - `AuthService.completeVendorSignup(input, device, ctx): Promise<AuthResult>`
  - `address` is validated but **not stored at sign-up** (an `Address` row needs a city, which sign-up doesn't ask). The app carries it into the onboarding form as a prefill; it's persisted as the vendor address in Task 3.

- [ ] **Step 1: Write failing tests** — `vendor-signup.spec.ts`:
  - `start rejects when phone already registered` → expect `AppError` code `PHONE_TAKEN`, `otp.send` not called
  - `start rejects when email already registered` → `EMAIL_TAKEN`
  - `start sends LOGIN otp to phone` → `otp.send(phone, 'LOGIN', ip)` called once
  - `verify creates user with phone+email identities, password hash, CUSTOMER role, phoneVerifiedAt` → `prisma.user.create` called with `identities.create` containing `{provider:'PHONE'}` and `{provider:'EMAIL'}`; `passwordHash` not equal to the plain password
  - `verify returns tokens for app VENDOR` → `completeLogin` called with `'VENDOR'`, `isNew = true`
  - `verify with wrong code creates nothing` → `otp.verify` throws, `user.create` not called
- [ ] **Step 2: Run** `npx vitest run src/modules/auth/vendor-signup.spec.ts` — expect FAIL (methods missing)
- [ ] **Step 3: Implement** DTOs, service methods (uniqueness check on active phone/email before `otp.send`; on verify: `otp.verify(phone,'LOGIN',code)` → re-check uniqueness → `argon2.hash(password, ARGON2_OPTS)` → `createUser` with both identities → `completeLogin(user,'VENDOR',device,ctx,true)`), controller routes calling them with `req.ip`/user-agent like existing `otp/verify` route.
- [ ] **Step 4: Run** the spec — PASS; then `npx vitest run` — all suites PASS; `npx tsc --noEmit -p tsconfig.json` clean.

---

### Task 2: `working_hours` and `aadhaar_last4` on vendors

**Files:**
- Modify: `bk_events_backend/api/prisma/schema.prisma` (model `Vendor`)
- Create: `bk_events_backend/api/prisma/migrations/20261125000000_vendor_onboarding/migration.sql`
- Modify: `docs/09-database.md` (vendors table)

**Interfaces:**
- Produces: `Vendor.workingHours Json? @map("working_hours")` shaped `{ mon..sun: { open: "HH:MM", close: "HH:MM" } | null }`; `Vendor.aadhaarLast4 String? @map("aadhaar_last4") @db.Char(4)`

- [ ] **Step 1:** Add both fields to schema; write migration `ALTER TABLE "vendors" ADD COLUMN "working_hours" JSONB, ADD COLUMN "aadhaar_last4" CHAR(4);`
- [ ] **Step 2: Run** `npm run deps:up` (if DB down), `npx prisma migrate deploy`, `npx prisma generate` — expect "1 migration applied", client generated
- [ ] **Step 3:** Update `docs/09-database.md` vendors line with both columns (+ note: Aadhaar last 4 only)
- [ ] **Step 4: Run** `npx tsc --noEmit -p tsconfig.json` and `npx vitest run` — PASS

---

### Task 3: One-shot vendor onboarding endpoint

**Files:**
- Modify: `bk_events_backend/api/src/modules/vendors/dto/vendors.dto.ts` (add `VendorOnboardingDto` + nested DTOs)
- Modify: `bk_events_backend/api/src/modules/vendors/vendors.service.ts` (add `onboard`)
- Modify: `bk_events_backend/api/src/modules/vendors/vendor.controller.ts` (route; no `VendorContext` guard — caller has no vendor yet; same guard setup as `POST /vendor/register`)
- Modify: `bk_events_backend/api/src/modules/vendors/kyc.ts` (`kycMissing`: drop the `location` requirement)
- Modify: `bk_events_backend/api/src/modules/vendors/vendors.service.ts` (`getProfile`, `verificationStatus` responses include `working_hours`, `aadhaar_last4`)
- Test: `bk_events_backend/api/src/modules/vendors/onboarding.spec.ts` (new), update `kyc.spec.ts`

**Interfaces:**
- Consumes: Task 2 fields; existing `assertCategories`, `crypto.encrypt`, `media.requireReady(mediaId, ownerId, 'KYC_DOCUMENT')`, `isValidGstin`, `gstinMatchesPan`, `kycMissing`, `nextVendorStatus('DRAFT','SUBMIT')`
- Produces:
  - `POST /api/v1/vendor/onboarding` (`@Idempotent()`), body `VendorOnboardingDto`:
    - `business_name` (2–150), `legal_type` (LEGAL_TYPES), `category_ids` (1–10 uuid), `description?`
    - `city_id` uuid, `address { line1 (5–300), line2?, postal_code (6 digits) }`
    - `working_hours` `{ mon..sun: {open,close} | null }` (HH:MM, close > open)
    - `bank { holder_name, account_no (9–18 digits), account_no_confirm, ifsc (IFSC_RE), bank_name? }`
    - `pan` (PAN_RE), `gstin?` (GSTIN_RE), `fssai_no?` (FSSAI_RE), `aadhaar_last4` (`^\d{4}$`)
    - `documents: Array<{ doc_type: DocType; media_id: uuid }>` (1–10)
  - → `201 { vendor_id, status: 'PENDING', slug }`
  - `VendorsService.onboard(user: AuthUser, input: OnboardingInput): Promise<{vendor_id; status; slug}>`
- Behaviour, all inside one `$transaction`:
  1. refuse if user already owns a non-deleted vendor (409 `ALREADY_ONBOARDED`)
  2. validate account match, GSTIN checksum + PAN match, categories exist
  3. create vendor (owner staff, categories PENDING, service area = city)
  4. create bank account (primary, encrypted; no OTP)
  5. create documents after `requireReady`
  6. compute `kycMissing` from the in-transaction data; if anything is missing → throw 400 with the list (nothing persists)
  7. set status `PENDING`, verification log `DRAFT→PENDING note 'self sign-up'`, outbox `vendor.submitted`, audit `vendor.onboard`

- [ ] **Step 1: Write failing tests** `onboarding.spec.ts`:
  - `creates vendor, bank, documents and ends PENDING`
  - `rejects mismatched account numbers` (400, nothing created)
  - `rejects GSTIN not matching PAN`
  - `requires GST_CERT when gstin given` (400 lists `documents.GST_CERT`)
  - `requires FSSAI doc + number for categories that require it`
  - `409 when user already owns a vendor`
  - `stores aadhaar_last4 and working_hours; never a 12-digit aadhaar` (DTO rejects `aadhaar_last4: '123456789012'`)
  - `rolls back when a document media is not READY` (no vendor row)
  - `kyc.spec`: `kycMissing no longer requires location`
- [ ] **Step 2: Run** specs — FAIL
- [ ] **Step 3: Implement** DTOs, `onboard`, route, `kycMissing` change, profile/verification response fields
- [ ] **Step 4: Run** `npx vitest run` + `tsc` — PASS
- [ ] **Step 5: Live check** (API running): sign up via Task 1 endpoints with curl, upload 3 KYC media via `/media/upload-url` + confirm, call onboarding → `status: PENDING`; `GET /admin/vendors?tab=main` shows it with status Pending

---

### Task 4: Admin — hide Draft

**Files:**
- Modify: `bk_events_backend/api/src/modules/vendors/admin-vendors.service.ts` (`list`: `tab === 'main'` default exclusion adds `'DRAFT'`)
- Modify: `bk_events_admin/src/app/(console)/vendors/page.tsx` (remove `"DRAFT"` from `MAIN_STATUSES`)
- Test: `bk_events_backend/api/src/modules/vendors/vendors.service.spec.ts` or new `admin-vendors-list.spec.ts`

**Interfaces:** none new.

- [ ] **Step 1: Failing test** `main tab excludes DRAFT, SUSPENDED, REJECTED, DEACTIVATED` (assert prisma `where.status.notIn` contains `'DRAFT'`)
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement** both edits
- [ ] **Step 4: Run** API tests PASS; admin `npx tsc --noEmit` + `npx eslint src` clean

---

### Task 5: Vendor app — Sign up + email login

**Files:**
- Create: `bk_events_vendor_app/lib/features/auth/signup_screen.dart` (`SignupScreen`: form → OTP step)
- Modify: `bk_events_vendor_app/lib/features/auth/login_screen.dart` (tabs: "Mobile OTP" | "Email"; link "New partner? Sign up" → `/signup`)
- Modify: `bk_events_vendor_app/lib/core/providers.dart` (`SessionNotifier.startSignup(SignupForm)`, `completeSignup(SignupForm, code)`, `loginEmail(email, password)`; all save tokens like `verifyOtp`)
- Modify: `bk_events_vendor_app/lib/core/router.dart` (`/signup` allowed while signed out)
- Test: `bk_events_vendor_app/test/signup_test.dart`

**Interfaces:**
- Produces: `class SignupForm { String fullName, phone /*E164*/, email, address, password; Map<String,dynamic> toJson(); }`; after `completeSignup`, `Session.signedIn = true`, `vendorId = null`; `signupAddressProvider` (StateProvider<String?>) holds the address for prefill in Task 6.

- [ ] **Step 1: Failing widget tests** `signup_test.dart`:
  - `Continue disabled until all fields valid` (10-digit Indian mobile 6–9 start, valid email, address ≥ 5 chars, password ≥ 10, confirm equal)
  - `shows "Passwords do not match"` when confirm differs
  - `SignupForm.toJson sends +91 phone and trims fields`
  - `login screen shows Sign up link and Email tab`
- [ ] **Step 2: Run** `flutter test test/signup_test.dart` — FAIL
- [ ] **Step 3: Implement** screens + notifier methods (POST `/auth/vendor/signup/start`, then `/verify` with same form + code; email login POST `/auth/email/login` with `app: 'VENDOR'`); OTP step reuses the 6-digit field pattern from `login_screen.dart`; API errors shown via `ApiException.message`
- [ ] **Step 4: Run** `flutter test` (all) + `flutter analyze` — PASS / no issues

---

### Task 6: Vendor app — Complete details + Under-verification home

**Files:**
- Create: `bk_events_vendor_app/lib/features/business/onboarding_screen.dart` (`OnboardingScreen`, sections: Business, Location, Working hours, Bank, Identity (Aadhaar last 4 + photo, PAN + photo), GST (optional + certificate), FSSAI (only if a selected category's `required_doc_types` contains `FSSAI`), Bank proof photo)
- Modify: `bk_events_vendor_app/lib/features/business/business_repository.dart` (`submitOnboarding(WidgetRef, OnboardingForm) → Future<String vendorId>`; categories already loaded by `categoriesProvider` — ensure it exposes `requiredDocTypes`)
- Modify: `bk_events_vendor_app/lib/features/business/business_screens.dart` (business picker: "Register a business" opens `/onboarding` instead of the old register form)
- Modify: `bk_events_vendor_app/lib/core/router.dart` (signed in + no businesses → `/onboarding`; `/onboarding` route)
- Modify: `bk_events_vendor_app/lib/features/home/home_screen.dart` (banner when vendor status ∈ {PENDING, UNDER_REVIEW, RESUBMITTED}: "Under verification — we'll notify you once approved"; REJECTED banner links to `/verification`)
- Modify: `bk_events_vendor_app/lib/features/profile/more_screen.dart` (status chip)
- Test: `bk_events_vendor_app/test/onboarding_test.dart`

**Interfaces:**
- Consumes: Task 3 endpoint/body; `uploadMedia(api, MediaPurpose.kycDocument, file)` from `core/api/media_upload.dart` (returns media id — check current return type and use `.id` if it's a record); `signupAddressProvider` (Task 5)
- Produces: `class OnboardingForm { ...; Map<String,dynamic> toJson(); }` with `working_hours` keys `mon..sun`

- [ ] **Step 1: Failing tests** `onboarding_test.dart`:
  - `OnboardingForm.toJson builds working_hours with closed days null`
  - `submit disabled until required documents attached (Aadhaar, PAN, bank proof)`
  - `GST certificate becomes required once GSTIN entered`
  - `FSSAI section appears only for categories requiring FSSAI`
  - `account number confirmation mismatch shows error`
  - `aadhaar field accepts exactly 4 digits`
  - `home shows Under verification banner for PENDING`
- [ ] **Step 2: Run** — FAIL
- [ ] **Step 3: Implement**; on success: `selectVendor(vendorId)` → GoRouter to `/home`
- [ ] **Step 4: Run** `flutter test` + `flutter analyze` — PASS

---

### Task 7: End-to-end verification

- [ ] **Step 1:** API + admin running (`npm run start:dev`, `npm run dev`); vendor app on web (`flutter run -d web-server --web-port 5001 --dart-define=API_BASE=http://localhost:3000/api/v1`) or phone
- [ ] **Step 2:** New phone `+9190000003xx`: Sign up → OTP (API log) → Complete details with sample images → lands on Home with "Under verification"
- [ ] **Step 3:** Admin → Vendors: new vendor at top, status Pending, ✓/✗ visible; no Draft rows; status filter has no Draft
- [ ] **Step 4:** Accept (KYC override not needed since docs uploaded) → vendor app banner gone after refresh; Reject flow returns banner "Changes needed"
- [ ] **Step 5:** Log out → log in with email + password works
- [ ] **Step 6:** Full suites: API `npx vitest run`, admin tsc/lint, vendor app `flutter test` (note pre-existing failing `chat_reviews_test` until its config fix lands — fix the default API base back to `http://10.0.2.2:3000/api/v1` in `lib/core/config.dart` as part of this task so the suite is green)
