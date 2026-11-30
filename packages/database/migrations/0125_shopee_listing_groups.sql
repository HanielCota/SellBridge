ALTER TABLE "listing_targets" ADD COLUMN "shopee_group_id" uuid;--> statement-breakpoint
ALTER TABLE "listing_targets" ADD COLUMN "shopee_variation_started_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "listing_targets_shopee_group_idx" ON "listing_targets" USING btree ("shopee_group_id") WHERE "listing_targets"."shopee_group_id" is not null;