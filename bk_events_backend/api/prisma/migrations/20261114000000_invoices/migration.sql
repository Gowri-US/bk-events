-- Invoices: numbers unique per issuer (platform or vendor-on-behalf), credit-note link, gapless sequences.

-- DropIndex
DROP INDEX "invoices_number_key";

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "issuer" VARCHAR(40) NOT NULL DEFAULT 'PLATFORM',
ADD COLUMN     "original_id" UUID;

-- CreateTable
CREATE TABLE "invoice_sequences" (
    "series" VARCHAR(80) NOT NULL,
    "last" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "invoice_sequences_pkey" PRIMARY KEY ("series")
);

-- CreateIndex
CREATE INDEX "invoices_vendor_id_kind_idx" ON "invoices"("vendor_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_issuer_number_key" ON "invoices"("issuer", "number");

