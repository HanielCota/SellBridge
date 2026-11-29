CREATE TABLE "marketplace_listing_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" text NOT NULL,
	"store_connection_id" uuid NOT NULL,
	"external_listing_id" text NOT NULL,
	"supplier_product_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "external_listing_id" text;--> statement-breakpoint
ALTER TABLE "marketplace_listing_links" ADD CONSTRAINT "marketplace_listing_links_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_listing_links" ADD CONSTRAINT "marketplace_listing_links_store_fk" FOREIGN KEY ("store_connection_id") REFERENCES "public"."store_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_listing_links" ADD CONSTRAINT "marketplace_listing_links_product_fk" FOREIGN KEY ("supplier_product_id") REFERENCES "public"."supplier_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "marketplace_listing_links_store_listing_idx" ON "marketplace_listing_links" USING btree ("store_connection_id","external_listing_id");--> statement-breakpoint
CREATE INDEX "marketplace_listing_links_tenant_idx" ON "marketplace_listing_links" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "marketplace_listing_links_product_idx" ON "marketplace_listing_links" USING btree ("supplier_product_id");--> statement-breakpoint
CREATE INDEX "order_items_unlinked_listing_idx" ON "order_items" USING btree ("tenant_id","external_listing_id") WHERE "order_items"."supplier_product_id" is null;