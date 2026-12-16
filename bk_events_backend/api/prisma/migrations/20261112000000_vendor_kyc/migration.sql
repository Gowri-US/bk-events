-- Vendors & KYC: OTP purpose for bank-account changes; per-category required KYC documents.
ALTER TYPE "OtpPurpose" ADD VALUE 'BANK_CHANGE';
ALTER TABLE "categories" ADD COLUMN "required_doc_types" "DocType"[] DEFAULT ARRAY[]::"DocType"[];
