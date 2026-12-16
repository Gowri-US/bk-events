-- Vendor self sign-up onboarding: Aadhaar last 4 digits (never the full number) and weekly working hours.
ALTER TABLE "vendors" ADD COLUMN "aadhaar_last4" CHAR(4), ADD COLUMN "working_hours" JSONB;
