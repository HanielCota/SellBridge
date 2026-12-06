ALTER TABLE "return_claims" ADD COLUMN "held_refund_cents" integer;--> statement-breakpoint
ALTER TABLE "return_claims" ADD COLUMN "held_refund_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "return_claims" ADD COLUMN "held_refunded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "return_claims" ADD COLUMN "held_refund_refused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "return_claims" ADD CONSTRAINT "return_claims_held_refund_check" CHECK ("return_claims"."held_refund_cents" is null or "return_claims"."held_refund_cents" > 0);