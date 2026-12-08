ALTER TABLE "shipment_payment_checkouts" ADD COLUMN "payer_fee_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "shipment_payments" ADD COLUMN "payer_fee_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "shipment_payments" ADD CONSTRAINT "shipment_payments_payer_fee_check" CHECK ("shipment_payments"."payer_fee_cents" >= 0);