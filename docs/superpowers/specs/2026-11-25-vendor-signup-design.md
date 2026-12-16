# Vendor sign-up & onboarding — design (approved 25 Nov 2026)

## Intent
Vendors can create an account themselves in the vendor app, fill all business details once, and wait for admin approval — instead of phone-OTP login + separate "add business" + separate KYC screens + Draft state.

## Flow
1. **Sign up** (link on login): full name, mobile (+91), email, address, password, confirm password → Continue → OTP to mobile → verify → account created (user with phone + email/password identities, VENDOR app tokens).
2. **Complete details** (one sectioned form): business name, legal type, categories; city + full address; working hours (per weekday open/close or closed); bank account (holder, account no ×2, IFSC); Aadhaar last 4 + card photo; PAN number + card photo; GST (optional) + certificate; FSSAI (only when a chosen category requires it). Submit → vendor created **and** submitted in one transaction → status **PENDING** ("Under verification").
3. **Home** opens immediately with an "Under verification" banner; profile shows status. Banner disappears once admin accepts.
4. **Admin**: new vendor appears with ✓/✗ (existing). **DRAFT is hidden** from the vendor list and status filter.
5. **Login**: phone OTP or email + password.

## Decisions
- OTP channel: mobile (vendors already log in by phone).
- Aadhaar: store last 4 digits only + card image as `ID_PROOF` document in the private bucket (Aadhaar Act limits storing full numbers).
- Bank account during onboarding skips the bank step-up OTP (phone verified minutes earlier); later bank changes keep the OTP.
- Working hours: new `vendors.working_hours` JSON column (schema + `docs/09-database.md`).
- Sign-up is stateless: client re-sends the form with the OTP code; no pending-signup table.

## Approaches considered
- Reuse existing endpoints from the app (register → profile → bank → docs → submit) — chosen against: 5+ calls, partial failure leaves Draft vendors.
- **One onboarding endpoint reusing existing service logic in a transaction — chosen.**

## Non-goals
Email OTP, map pin location, penny-drop, changing the admin accept/reject logic, customer app changes.
