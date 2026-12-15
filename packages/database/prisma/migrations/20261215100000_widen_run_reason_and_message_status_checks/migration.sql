ALTER TABLE "sequence_runs" DROP CONSTRAINT "chk_sequence_runs_stopped_reason";
ALTER TABLE "sequence_runs" ADD CONSTRAINT "chk_sequence_runs_stopped_reason" CHECK ("stopped_reason" IS NULL OR "stopped_reason" IN ('payment_received', 'invoice_voided', 'manual_stop', 'email_bounced', 'client_replied', 'subscription_cancelled', 'reassigned', 'spam_complaint'));

ALTER TABLE "sequence_runs" DROP CONSTRAINT "chk_sequence_runs_paused_reason";
ALTER TABLE "sequence_runs" ADD CONSTRAINT "chk_sequence_runs_paused_reason" CHECK ("paused_reason" IS NULL OR "paused_reason" IN ('spam_complaint', 'manual_pause', 'sequence_paused', 'email_failed'));

ALTER TABLE "messages" DROP CONSTRAINT "chk_messages_status";
ALTER TABLE "messages" ADD CONSTRAINT "chk_messages_status" CHECK ("status" IN ('queued', 'sent', 'delivered', 'bounced', 'failed', 'complained'));
