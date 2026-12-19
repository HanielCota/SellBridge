ALTER TABLE "developer_store_setups" ADD COLUMN "discount_state" text;--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD COLUMN "discount_error" text;--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD COLUMN "discount_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD COLUMN "discount_retry_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "developer_store_setups" ADD COLUMN "discount_id" text;--> statement-breakpoint
CREATE INDEX "developer_store_setups_discount_idx" ON "developer_store_setups" USING btree ("discount_state","discount_retry_at");