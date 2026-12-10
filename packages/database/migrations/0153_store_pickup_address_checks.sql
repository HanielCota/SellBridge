CREATE TYPE "public"."store_pickup_address_result" AS ENUM('ready', 'missing', 'not_marked', 'several_suppliers', 'no_supplier_address', 'unavailable');--> statement-breakpoint
CREATE TABLE "store_pickup_address_checks" (
	"store_connection_id" uuid PRIMARY KEY NOT NULL,
	"result" "store_pickup_address_result" NOT NULL,
	"supplier_id" uuid,
	"checked_at" timestamp with time zone NOT NULL,
	"applied_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "store_pickup_address_checks" ADD CONSTRAINT "store_pickup_address_checks_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_pickup_address_checks" ADD CONSTRAINT "store_pickup_address_checks_store_connection_fk" FOREIGN KEY ("store_connection_id") REFERENCES "public"."store_connections"("id") ON DELETE cascade ON UPDATE no action;