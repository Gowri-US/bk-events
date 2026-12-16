-- Gateway reconciliation runs/items (docs/13 §18.9).
-- CreateEnum
CREATE TYPE "ReconStatus" AS ENUM ('MATCHED', 'REPAIRED', 'MISMATCH', 'RESOLVED', 'IGNORED');
-- CreateTable
CREATE TABLE "gateway_recon_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "gateway" VARCHAR(20) NOT NULL DEFAULT 'RAZORPAY',
    "run_date" DATE NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "summary" JSONB,
    "error" TEXT,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,
    CONSTRAINT "gateway_recon_runs_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "gateway_recon_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "run_date" DATE NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "gateway_entity_id" VARCHAR(60) NOT NULL,
    "local_id" UUID,
    "status" "ReconStatus" NOT NULL,
    "detail" JSONB,
    "fee_minor" BIGINT,
    "tax_minor" BIGINT,
    "settlement_id" VARCHAR(40),
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "gateway_recon_items_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE UNIQUE INDEX "gateway_recon_runs_gateway_run_date_key" ON "gateway_recon_runs"("gateway", "run_date");
-- CreateIndex
CREATE INDEX "gateway_recon_items_status_run_date_idx" ON "gateway_recon_items"("status", "run_date");
-- CreateIndex
CREATE UNIQUE INDEX "gateway_recon_items_kind_gateway_entity_id_key" ON "gateway_recon_items"("kind", "gateway_entity_id");
