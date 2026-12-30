ALTER TABLE "shipment_payments" ADD COLUMN "refund_asked_at" timestamp with time zone;--> statement-breakpoint
-- Refunds asked before this column existed count as asked, so none is sent to Asaas again blindly.
-- Compared as text: Postgres refuses an enum value added earlier in the same migration run.
UPDATE "shipment_payments" SET "refund_asked_at" = "refund_requested_at" WHERE "provider"::text = 'asaas' AND "refund_requested_at" IS NOT NULL;
