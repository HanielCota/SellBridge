CREATE TABLE "listing_ai_generations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"store_name" text NOT NULL,
	"marketplace" "marketplace" NOT NULL,
	"publication_id" uuid NOT NULL,
	"source_hash" text NOT NULL,
	"step" integer NOT NULL,
	"model" text NOT NULL,
	"description" text,
	"image" "bytea",
	"image_mime_type" text,
	"input_tokens" integer,
	"text_output_tokens" integer,
	"image_output_tokens" integer,
	"cost_usd_nanos" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_ai_generation_step_check" CHECK ("listing_ai_generations"."step" between 0 and 3)
);
--> statement-breakpoint
ALTER TABLE "listing_targets" ADD COLUMN "published_description" text;--> statement-breakpoint
CREATE UNIQUE INDEX "listing_ai_generation_step_idx" ON "listing_ai_generations" USING btree ("store_id","publication_id","source_hash","step");--> statement-breakpoint
CREATE INDEX "listing_ai_generation_created_idx" ON "listing_ai_generations" USING btree ("created_at");