-- Plans: what the vendor gets, shown as ticks on the plan card; three-month plans.
ALTER TYPE "PlanInterval" ADD VALUE 'QUARTERLY' BEFORE 'YEARLY';
ALTER TABLE "subscription_plans" ADD COLUMN "features" TEXT[] NOT NULL DEFAULT '{}';

-- Notifications an admin sends by hand (docs/05 C8).
CREATE TYPE "PushAudience" AS ENUM ('CUSTOMER', 'VENDOR', 'ALL');
CREATE TYPE "CampaignStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT');
CREATE TABLE "push_campaigns" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "title" VARCHAR(80) NOT NULL,
  "body" VARCHAR(300) NOT NULL,
  "image_url" TEXT,
  "deep_link" VARCHAR(300),
  "audience" "PushAudience" NOT NULL,
  "city_id" UUID,
  "status" "CampaignStatus" NOT NULL DEFAULT 'QUEUED',
  "last_user_id" UUID,
  "recipients" INTEGER NOT NULL DEFAULT 0,
  "push_sent" INTEGER NOT NULL DEFAULT 0,
  "created_by" UUID NOT NULL,
  "sent_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "push_campaigns_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "push_campaigns" ADD CONSTRAINT "push_campaigns_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "cities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "push_campaigns_created_at_idx" ON "push_campaigns" ("created_at" DESC);
