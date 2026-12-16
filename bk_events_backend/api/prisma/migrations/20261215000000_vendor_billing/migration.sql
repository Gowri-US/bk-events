-- Vendor billing: commission or subscription per vendor, paid online or in cash.
CREATE TYPE "VendorBillingMode" AS ENUM ('COMMISSION', 'SUBSCRIPTION');
CREATE TYPE "BillingPayMethod" AS ENUM ('ONLINE', 'CASH');
ALTER TYPE "SubStatus" ADD VALUE 'PENDING_PAYMENT';

-- Every vendor starts on commission (docs/20 §3.1); a paid subscription switches them.
ALTER TABLE "vendors" ADD COLUMN "billing_mode" "VendorBillingMode" NOT NULL DEFAULT 'COMMISSION';

-- Commission still charged per booking under the plan (0 = none).
ALTER TABLE "subscription_plans" ADD COLUMN "commission_bps" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_commission_bps_check" CHECK ("commission_bps" BETWEEN 0 AND 3000);

ALTER TABLE "vendor_subscriptions"
  ADD COLUMN "amount_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "currency" CHAR(3) NOT NULL DEFAULT 'INR',
  ADD COLUMN "payment_method" "BillingPayMethod" NOT NULL DEFAULT 'CASH',
  ADD COLUMN "payment_reference" VARCHAR(80),
  ADD COLUMN "gateway_order_id" VARCHAR(40),
  ADD COLUMN "gateway_payment_id" VARCHAR(40),
  ADD COLUMN "paid_at" TIMESTAMPTZ,
  ADD COLUMN "cancelled_at" TIMESTAMPTZ,
  ADD COLUMN "recorded_by" UUID;

ALTER TABLE "vendor_subscriptions" ADD CONSTRAINT "vendor_subscriptions_amount_check" CHECK ("amount_minor" >= 0);
CREATE UNIQUE INDEX "vendor_subscriptions_gateway_order_id_key" ON "vendor_subscriptions" ("gateway_order_id");
CREATE UNIQUE INDEX "vendor_subscriptions_gateway_payment_id_key" ON "vendor_subscriptions" ("gateway_payment_id");
-- One unpaid subscription per vendor at a time.
CREATE UNIQUE INDEX "vendor_subscriptions_one_unpaid_idx" ON "vendor_subscriptions" ("vendor_id") WHERE "paid_at" IS NULL AND "cancelled_at" IS NULL;
-- Visibility check (customer search) and expiry sweep.
CREATE INDEX "vendor_subscriptions_vendor_id_ends_at_idx" ON "vendor_subscriptions" ("vendor_id", "ends_at");

-- One digital invitation per event.
CREATE UNIQUE INDEX "invitations_event_id_key" ON "invitations" ("event_id");
