CREATE TABLE "shopee_product_categories" (
	"tenant_id" text NOT NULL,
	"supplier_product_id" uuid NOT NULL,
	"category_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shopee_product_categories_pk" PRIMARY KEY("tenant_id","supplier_product_id")
);
--> statement-breakpoint
ALTER TABLE "shopee_product_categories" ADD CONSTRAINT "shopee_product_categories_tenant_id_organization_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopee_product_categories" ADD CONSTRAINT "shopee_product_categories_product_fk" FOREIGN KEY ("supplier_product_id") REFERENCES "public"."supplier_products"("id") ON DELETE cascade ON UPDATE no action;