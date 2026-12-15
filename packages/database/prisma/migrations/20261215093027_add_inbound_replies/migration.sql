-- CreateTable
CREATE TABLE "inbound_replies" (
    "email_id" VARCHAR(255) NOT NULL,
    "business_id" UUID NOT NULL,
    "company_name" VARCHAR(255) NOT NULL,
    "sequence_stopped" BOOLEAN NOT NULL,
    "reply_body" TEXT NOT NULL,
    "alert_sent_at" TIMESTAMPTZ,
    "alert_claimed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inbound_replies_pkey" PRIMARY KEY ("email_id","business_id")
);

-- CreateIndex
CREATE INDEX "idx_inbound_replies_business" ON "inbound_replies"("business_id");

-- AddForeignKey
ALTER TABLE "inbound_replies" ADD CONSTRAINT "inbound_replies_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
