CREATE TABLE "platform_fee_checks" (
	"shipment_payment_id" uuid PRIMARY KEY NOT NULL,
	"verdict" text NOT NULL,
	"asaas_split_id" text,
	"split_status" text,
	"split_cancellation_reason" text,
	"received_fee_cents" integer,
	"split_credit_date" date,
	"found_at" timestamp with time zone NOT NULL,
	"flagged_at" timestamp with time zone,
	CONSTRAINT "platform_fee_checks_verdict_check" CHECK ("platform_fee_checks"."verdict" in ('received','awaiting','no_fee','returned','missing','lower','cash','cancelled','blocked','refunded_unrecorded','unknown')),
	CONSTRAINT "platform_fee_checks_received_check" CHECK ("platform_fee_checks"."received_fee_cents" is null or "platform_fee_checks"."received_fee_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "platform_fee_checks" ADD CONSTRAINT "platform_fee_checks_shipment_payment_id_shipment_payments_id_fk" FOREIGN KEY ("shipment_payment_id") REFERENCES "public"."shipment_payments"("id") ON DELETE cascade ON UPDATE no action;