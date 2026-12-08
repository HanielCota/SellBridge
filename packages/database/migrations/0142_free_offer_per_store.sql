CREATE TABLE "free_sale_shop_uses" (
	"marketplace" "marketplace" NOT NULL,
	"external_shop_id" text NOT NULL,
	"sales_used" smallint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "free_sale_shop_uses_marketplace_external_shop_id_pk" PRIMARY KEY("marketplace","external_shop_id"),
	CONSTRAINT "free_sale_shop_uses_sales_used_check" CHECK ("free_sale_shop_uses"."sales_used" > 0)
);
