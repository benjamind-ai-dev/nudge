-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "attachment_bytes" INTEGER,
ADD COLUMN     "attachment_failure_reason" VARCHAR(30),
ADD COLUMN     "attachment_fetch_ms" INTEGER,
ADD COLUMN     "attachment_status" VARCHAR(20);

-- AlterTable
ALTER TABLE "sequence_steps" ADD COLUMN     "attach_invoice_pdf" BOOLEAN NOT NULL DEFAULT false;
