CREATE TABLE "listing_ai_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" text NOT NULL,
	"supplier_product_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"photo_position" integer NOT NULL,
	"attempt" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"failure_reason" text,
	"source_image_url" text,
	"description" text,
	"image" "bytea",
	"image_mime_type" text,
	"model" text NOT NULL,
	"input_tokens" integer,
	"text_output_tokens" integer,
	"image_output_tokens" integer,
	"cost_usd_nanos" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_ai_draft_attempt_check" CHECK ("listing_ai_drafts"."attempt" between 1 and 3),
	CONSTRAINT "listing_ai_draft_kind_check" CHECK ("listing_ai_drafts"."kind" in ('photo', 'description')),
	CONSTRAINT "listing_ai_draft_status_check" CHECK ("listing_ai_drafts"."status" in ('pending', 'ready', 'failed')),
	CONSTRAINT "listing_ai_draft_position_check" CHECK ("listing_ai_drafts"."photo_position" between 0 and 19)
);
--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "image_urls" text[];--> statement-breakpoint
ALTER TABLE "listing_ai_drafts" ADD CONSTRAINT "listing_ai_drafts_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_ai_drafts" ADD CONSTRAINT "listing_ai_drafts_supplier_product_id_supplier_products_id_fk" FOREIGN KEY ("supplier_product_id") REFERENCES "public"."supplier_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "listing_ai_draft_attempt_idx" ON "listing_ai_drafts" USING btree ("tenant_id","supplier_product_id","kind","photo_position","attempt") WHERE "listing_ai_drafts"."status" <> 'failed';--> statement-breakpoint
CREATE INDEX "listing_ai_draft_product_idx" ON "listing_ai_drafts" USING btree ("tenant_id","supplier_product_id");--> statement-breakpoint
CREATE INDEX "listing_ai_draft_created_idx" ON "listing_ai_drafts" USING btree ("created_at");