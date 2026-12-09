ALTER TABLE "listing_targets" ADD COLUMN "removal_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "listing_targets" ADD COLUMN "removal_error" text;--> statement-breakpoint
CREATE INDEX "listing_targets_removal_requested_idx" ON "listing_targets" USING btree ("removal_requested_at") WHERE "listing_targets"."removal_requested_at" is not null;