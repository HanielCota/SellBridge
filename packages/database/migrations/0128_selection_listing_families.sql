ALTER TABLE "listing_families" ALTER COLUMN "model_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "variant_color" text;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "variant_size" text;